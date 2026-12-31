import { Database, Model, Q } from '@nozbe/watermelondb';
import { combineLatest, merge } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import type WorkOrder from '../models/workOrder';
import type Comment from '../models/comment';
import {
  assertSnapshot,
  LocalOperation,
  LocalWorkOrderCreation,
  WorkOrderCreationInput,
  WorkOrderCreationOptions,
  OfflineError,
  OfflineSnapshot,
  OfflineTask,
  OFFLINE_LIMITS,
  OperationReceipt,
  OperationRequest,
  OperationStatus,
  PendingWork,
  PreparedWorkOrderSummary,
  WorkOrderActivity,
  PreparedWorkOrderView,
  TaskDraft,
  TaskView,
  TaskField,
  CommentDraft,
  operationField,
  operationText,
  utf8ByteLength,
  isTaskOperation,
  transferIds,
  AttachmentDraft,
  FileTarget,
  LocalFile,
  OfflineAsset,
  OfflineLabor,
  ObservedServerTimer,
  OfflineTimeView,
  TimePayload,
  TimeOperation,
  TimerStartOperation,
  TimerDraft,
  ManualTimeDraft,
  ManualTimeInput,
  NO_TIME_PERMISSIONS,
  isTimeOperation,
  isStatusOperation,
  StatusDraft,
  StatusInput,
  StatusOperation,
  OfflineStatusView,
  ClosureCheck,
  validClosureRequirements,
  PreparationRequest,
  PreparationSource
} from './types';

const WORK_ORDERS = 'offline_work_orders';
const TASKS = 'offline_tasks';
const DRAFTS = 'offline_drafts';
const OPERATIONS = 'offline_operations';
const FILES = 'offline_files';
const ASSETS = 'offline_assets';
const WORK_ORDER_OPTIONS = 'offline_work_order_options';
const CREATION_PREFIX = 'local-work-order:';
const attachmentDraftId = (workOrderId: number, taskId?: number) =>
  taskId == null
    ? `work-order:${workOrderId}:attachments`
    : `task:${taskId}:attachments`;
type AssetAccess = {
  observedAt: string;
  canRead: boolean;
  canScan: boolean;
  lastDeniedAt?: string;
};
type AssetCopy = {
  asset: OfflineAsset;
  refs: number[];
  observedAt: string;
  available: boolean;
};
type StoredSnapshot = OfflineSnapshot & {
  keepCompletedCopy?: boolean;
  removeAfterOperationId?: string;
  creation?: PreparedWorkOrderSummary['creation'] & { taskIds: number[] };
};
type PreparationQueue = {
  requests: PreparationRequest[];
  handledNotifications: number[];
};
export type PreparationRemoval = 'explicit' | 'clean' | 'closure' | 'capacity';
const PREPARATION_QUEUE_KEY = 'atlas.offline.preparation-queue';

const UNRESOLVED: OperationStatus[] = [
  'QUEUED',
  'SENDING',
  'UNKNOWN',
  'CONFLICT',
  'REJECTED'
];
const ACTIVE: OperationStatus[] = ['QUEUED', 'SENDING', 'UNKNOWN'];
const failedDatabases = new WeakSet<Database>();
const raw = (row: Model, key: string) => row._getRaw(key);
const json = <T>(row: Model, key = 'payload'): T =>
  JSON.parse(String(raw(row, key)));
function waitsForSnapshot(operation: LocalOperation): boolean {
  if (operation.status !== 'APPLIED') return false;
  const { request } = operation;
  if (request.type === 'CREATE_COMMENT') {
    return (
      operation.serverCommentId == null &&
      operation.receipt?.visibility === 'VISIBLE'
    );
  }
  return (
    !operation.snapshotConfirmed &&
    ([
      'UPDATE_COMMENT',
      'DELETE_COMMENT',
      'ADD_TASK_IMAGES',
      'UPDATE_WORK_ORDER_ATTACHMENTS'
    ].includes(request.type) ||
      isTimeOperation(request) ||
      isStatusOperation(request))
  );
}
const draftId = (taskId: number, field: TaskField = 'value') =>
  `${taskId}:${field}`;
const commentDraftId = (workOrderId: number) =>
  `work-order:${workOrderId}:comment`;
const timerDraftId = (id: number) => `work-order:${id}:timer`;
const manualTimeDraftId = (id: number) => `work-order:${id}:manual-time`;
const statusDraftId = (id: number) => `work-order:${id}:status`;

interface RepositoryOptions {
  uuid: () => string;
  now?: () => number;
}

export class OfflineRepository {
  private now: () => number;

  constructor(
    public readonly database: Database,
    public readonly contextKey: string,
    private readonly options: RepositoryOptions
  ) {
    this.now = options.now || Date.now;
  }

  private collection(name: string) {
    return this.database.get<Model>(name);
  }
  private async find(table: string, id: string): Promise<Model | null> {
    const rows = await this.collection(table).query(Q.where('id', id)).fetch();
    return rows[0] || null;
  }
  private assertStorage() {
    if (failedDatabases.has(this.database))
      throw new OfflineError('STORAGE_FAILED');
  }
  private async commit(records: Model[]) {
    try {
      await this.database.batch(records);
    } catch (error) {
      // A failed Watermelon batch may leave prepared in-memory models changed.
      // Never let that memory state be mistaken for a durable confirmation.
      failedDatabases.add(this.database);
      throw new OfflineError('STORAGE_FAILED');
    }
  }
  private create(
    table: string,
    id: string,
    fields: Record<string, string | number | boolean | null>
  ) {
    return this.collection(table).prepareCreate((record) => {
      record._raw.id = id;
      for (const [key, value] of Object.entries(fields))
        record._setRaw(key, value);
    });
  }
  private change(
    row: Model,
    fields: Record<string, string | number | boolean | null>
  ) {
    return row.prepareUpdate((record) => {
      for (const [key, value] of Object.entries(fields))
        record._setRaw(key, value);
    });
  }
  private async nextDraftRevision(): Promise<{
    revision: number;
    row: Model | null;
  }> {
    const clock = await this.find('offline_draft_clock', 'revision');
    const revision = clock ? Number(raw(clock, 'revision')) + 1 : 1;
    if (!Number.isSafeInteger(revision))
      throw new OfflineError('REVISION_LIMIT');
    return { revision, row: clock };
  }
  private clockChange(clock: { revision: number; row: Model | null }) {
    return clock.row
      ? this.change(clock.row, { revision: clock.revision })
      : this.create('offline_draft_clock', 'revision', {
          revision: clock.revision
        });
  }
  private operation(row: Model): LocalOperation {
    return {
      id: row.id,
      request: json<OperationRequest>(row, 'request'),
      status: raw(row, 'status') as OperationStatus,
      attemptCount: Number(raw(row, 'attempt_count')),
      receipt: raw(row, 'receipt')
        ? json<OperationReceipt>(row, 'receipt')
        : null,
      submittedRevision: raw(row, 'submitted_revision') as number | null,
      serverCommentId: raw(row, 'server_comment_id') as number | null,
      snapshotConfirmed: raw(row, 'snapshot_confirmed') === true,
      createdAt: Number(raw(row, 'created_at')),
      updatedAt: Number(raw(row, 'updated_at'))
    };
  }
  private async unresolvedRows(taskId?: number, workOrderId?: number) {
    const rows = await this.collection(OPERATIONS)
      .query(
        Q.where('status', Q.oneOf(UNRESOLVED)),
        ...(taskId === undefined ? [] : [Q.where('task_id', String(taskId))]),
        ...(workOrderId === undefined
          ? []
          : [Q.where('work_order_id', String(workOrderId))]),
        Q.sortBy('created_at', Q.asc)
      )
      .fetch();
    return rows
      .filter(
        (row) =>
          taskId === undefined || isTaskOperation(this.operation(row).request)
      )
      .sort((a, b) => {
        const ar = raw(a, 'submitted_revision'),
          br = raw(b, 'submitted_revision');
        return ar != null && br != null
          ? Number(ar) - Number(br)
          : Number(raw(a, 'created_at')) - Number(raw(b, 'created_at'));
      });
  }
  private async usableTask(
    workOrderId: number,
    taskId: number,
    editing = false,
    field: TaskField = 'value'
  ) {
    const [workOrder, task] = await Promise.all([
      this.find(WORK_ORDERS, String(workOrderId)),
      this.find(TASKS, String(taskId))
    ]);
    if (
      !workOrder ||
      !raw(workOrder, 'available') ||
      !task ||
      !raw(task, 'available') ||
      raw(task, 'work_order_id') !== String(workOrderId)
    ) {
      throw new OfflineError('TARGET_UNAVAILABLE');
    }
    if (editing && json<OfflineSnapshot>(workOrder).canEdit !== true) {
      throw new OfflineError('EDIT_FORBIDDEN');
    }
    const server = json<OfflineTask>(task);
    if (
      editing &&
      field === 'value' &&
      server.taskBase.user &&
      server.taskBase.user.id !== JSON.parse(this.contextKey)[2]
    )
      throw new OfflineError('EDIT_FORBIDDEN');
    return { workOrder, task, server };
  }

  async getAvailabilityRevision(workOrderId: number): Promise<number> {
    const row = await this.find(WORK_ORDERS, String(workOrderId));
    return row ? Number(raw(row, 'availability_revision')) : 0;
  }

  private async readPreparationQueue(): Promise<PreparationQueue> {
    this.assertStorage();
    return (
      (await this.database.localStorage.get<PreparationQueue>(
        PREPARATION_QUEUE_KEY
      )) || { requests: [], handledNotifications: [] }
    );
  }

  async getPreparationRequests(): Promise<PreparationRequest[]> {
    return (await this.readPreparationQueue()).requests;
  }

  queuePreparations(
    workOrderIds: number[],
    source: PreparationSource,
    allowed: () => boolean,
    notificationId?: number
  ): Promise<{ requests: PreparationRequest[]; added: boolean }> {
    return this.database.write(async () => {
      const queue = await this.readPreparationQueue();
      if (
        !allowed() ||
        (notificationId !== undefined &&
          queue.handledNotifications.includes(notificationId))
      )
        return { requests: queue.requests, added: false };
      let added = false;
      for (const workOrderId of new Set(workOrderIds)) {
        if (!Number.isSafeInteger(workOrderId) || workOrderId <= 0) continue;
        if (await this.find(WORK_ORDERS, String(workOrderId))) continue;
        const existing = queue.requests.find(
          (item) => item.workOrderId === workOrderId
        );
        if (existing && source !== 'MANUAL') continue;
        if (
          existing &&
          existing.source === 'MANUAL' &&
          existing.state === 'WAITING'
        )
          continue;
        queue.requests = queue.requests.filter((item) => item !== existing);
        queue.requests.push({
          id: this.options.uuid(),
          workOrderId,
          source,
          state: 'WAITING'
        });
        added = true;
      }
      if (!allowed()) throw new OfflineError('CONTEXT_CHANGED');
      if (notificationId !== undefined) {
        queue.handledNotifications.push(notificationId);
        queue.handledNotifications = queue.handledNotifications.slice(-250);
      }
      if (added || notificationId !== undefined)
        await this.database.localStorage.set(PREPARATION_QUEUE_KEY, queue);
      return { requests: queue.requests, added };
    });
  }

  settlePreparationRequest(
    requestId: string,
    state: PreparationRequest['state'] | null
  ): Promise<PreparationRequest[]> {
    return this.database.write(async () => {
      const queue = await this.readPreparationQueue();
      const request = queue.requests.find((item) => item.id === requestId);
      if (!request || request.state === state) return queue.requests;
      if (state) request.state = state;
      else
        queue.requests = queue.requests.filter((item) => item.id !== requestId);
      await this.database.localStorage.set(PREPARATION_QUEUE_KEY, queue);
      return queue.requests;
    });
  }

  async beginPreparation(workOrderId: number): Promise<string | null> {
    this.assertStorage();
    return this.database.write(async () => {
      if (await this.find(WORK_ORDERS, String(workOrderId))) return null;
      if (await this.find('offline_cleanup', String(workOrderId))) {
        throw new OfflineError('REMOVAL_PENDING');
      }
      const token = this.options.uuid();
      await this.commit([
        this.create('offline_cleanup', String(workOrderId), {
          created_at: this.now(),
          kind: 'PREPARATION',
          token
        })
      ]);
      return token;
    });
  }

  async prepareSnapshot(
    snapshot: OfflineSnapshot,
    expectedAvailabilityRevision?: number,
    preparationToken?: string | null,
    firstPreparation?: { manual: boolean; allowed(): boolean }
  ): Promise<void> {
    assertSnapshot(snapshot);
    this.assertStorage();
    await this.database.write(async () => {
      const workOrderId = String(snapshot.workOrder.id);
      const [existing, oldTasks] = await Promise.all([
        this.find(WORK_ORDERS, workOrderId),
        this.collection(TASKS)
          .query(Q.where('work_order_id', workOrderId))
          .fetch()
      ]);
      if (!existing) {
        const copies = await this.getPreparedWorkOrderSummaries();
        if (
          copies.filter(({ id }) => id > 0).length >=
          OFFLINE_LIMITS.preparedWorkOrders
        )
          throw new OfflineError('PREPARED_LIMIT');
      }
      if (
        (expectedAvailabilityRevision !== undefined &&
          expectedAvailabilityRevision !==
            Number(existing ? raw(existing, 'availability_revision') : 0)) ||
        (expectedAvailabilityRevision === undefined &&
          existing &&
          !raw(existing, 'available'))
      ) {
        throw new OfflineError('STALE_PREPARATION');
      }
      const cleanup = await this.find('offline_cleanup', workOrderId);
      const ownsIntent =
        !!cleanup &&
        raw(cleanup, 'kind') === 'PREPARATION' &&
        raw(cleanup, 'token') === preparationToken;
      if ((cleanup && !ownsIntent) || (preparationToken && !ownsIntent)) {
        throw new OfflineError('REMOVAL_PENDING');
      }
      const previousSnapshot = existing ? json<StoredSnapshot>(existing) : null;
      if (
        existing &&
        Date.parse(String(raw(existing, 'prepared_at'))) >
          Date.parse(snapshot.preparedAt)
      )
        return;
      const previous = new Map(oldTasks.map((task) => [task.id, task]));
      // Read/validate all identities before preparing any model changes.
      for (const task of snapshot.tasks) {
        const other =
          previous.get(String(task.id)) ||
          (await this.find(TASKS, String(task.id)));
        if (other && raw(other, 'work_order_id') !== workOrderId) {
          throw new OfflineError('TASK_IDENTITY');
        }
      }
      const associations: { row: Model; commentId: number }[] = [];
      const seenOperations = new Set<string>();
      for (const comment of snapshot.comments) {
        if (!comment.sourceOperationId) continue;
        const sourceKey = `${comment.user?.id}:${comment.sourceOperationId}`;
        if (seenOperations.has(sourceKey))
          throw new OfflineError('INVALID_SNAPSHOT');
        seenOperations.add(sourceKey);
        const row = await this.find(OPERATIONS, comment.sourceOperationId);
        if (!row) continue;
        const operation = this.operation(row);
        if (comment.user?.id !== operation.request.userId) continue;
        if (
          operation.request.type !== 'CREATE_COMMENT' ||
          operation.request.workOrderId !== snapshot.workOrder.id ||
          (operation.serverCommentId != null &&
            operation.serverCommentId !== comment.id) ||
          (operation.receipt?.commentId != null &&
            operation.receipt.commentId !== comment.id)
        )
          throw new OfflineError('INVALID_SNAPSHOT');
        if (operation.serverCommentId == null)
          associations.push({ row, commentId: comment.id });
      }
      if (firstPreparation && !firstPreparation.allowed())
        throw new OfflineError('PREPARATION_PAUSED');
      const records: Model[] = [
        ...(await this.snapshotFileChanges(snapshot)),
        ...(await this.snapshotAssetChanges(snapshot))
      ];
      associations.forEach(({ row, commentId }) =>
        records.push(this.change(row, { server_comment_id: commentId }))
      );
      for (const row of await this.collection(OPERATIONS)
        .query(Q.where('work_order_id', String(workOrderId)), Q.where('status', 'APPLIED'))
        .fetch()) {
        const operation = this.operation(row);
        if (
          (operation.request.type === 'UPDATE_COMMENT' ||
            operation.request.type === 'DELETE_COMMENT') &&
          !operation.snapshotConfirmed &&
          operation.receipt &&
          Date.parse(snapshot.preparedAt) >=
            Date.parse(operation.receipt.receivedAt)
        ) records.push(this.change(row, { snapshot_confirmed: true }));
      }
      for (const timeRow of await this.timeRows(snapshot.workOrder.id)) {
        const op = this.operation(timeRow),
          time = op.receipt?.timeResult;
        if (
          op.status === 'APPLIED' &&
          !op.snapshotConfirmed &&
          time &&
          snapshot.labors?.some(
            (labor) =>
              labor.id === time.laborId && labor.version >= time.laborVersion
          )
        )
          records.push(this.change(timeRow, { snapshot_confirmed: true }));
      }
      let removeAfterOperationId = previousSnapshot?.removeAfterOperationId;
      for (const op of await this.statusOperations(snapshot.workOrder.id)) {
        if (
          removeAfterOperationId === op.id &&
          op.receipt?.statusResult &&
          (snapshot.timerStatusRevision > op.receipt.statusResult.revision ||
            (snapshot.timerStatusRevision ===
              op.receipt.statusResult.revision &&
              snapshot.workOrder.status !== 'COMPLETE'))
        )
          removeAfterOperationId = undefined;
        if (
          op.status === 'APPLIED' &&
          !op.snapshotConfirmed &&
          op.receipt?.statusResult &&
          (snapshot.timerStatusRevision || 0) >=
            op.receipt.statusResult.revision
        ) {
          const statusRow = await this.find(OPERATIONS, op.id);
          if (statusRow)
            records.push(this.change(statusRow, { snapshot_confirmed: true }));
        }
      }
      if (ownsIntent) records.push(cleanup!.prepareDestroyPermanently());
      // Tasks live in their own table; do not maintain a second mutable copy.
      const workOrderFields = {
        payload: JSON.stringify({
          ...snapshot,
          tasks: [],
          assets: [],
          keepCompletedCopy:
            previousSnapshot?.keepCompletedCopy ||
            (firstPreparation?.manual &&
              snapshot.workOrder.status === 'COMPLETE') ||
            undefined,
          removeAfterOperationId,
          creation: previousSnapshot?.creation
        }),
        prepared_at: snapshot.preparedAt,
        available: true,
        unavailable_reason: null,
        availability_revision: Number(
          existing ? raw(existing, 'availability_revision') : 0
        )
      };
      records.push(
        existing
          ? this.change(existing, workOrderFields)
          : this.create(WORK_ORDERS, workOrderId, workOrderFields)
      );
      for (const task of snapshot.tasks) {
        const id = String(task.id);
        const prior = previous.get(id);
        const priorServer = prior ? json<OfflineTask>(prior) : null;
        // A late snapshot must not regress a task confirmed by an HTTP patch/receipt.
        const canonical =
          priorServer && priorServer.version > task.version
            ? priorServer
            : task;
        const fields = {
          work_order_id: workOrderId,
          payload: JSON.stringify(canonical),
          available: true,
          unavailable_reason: null
        };
        records.push(
          prior ? this.change(prior, fields) : this.create(TASKS, id, fields)
        );
        previous.delete(id);
      }
      for (const missing of previous.values()) {
        records.push(
          this.change(missing, {
            available: false,
            unavailable_reason: 'TASK_REMOVED'
          })
        );
      }
      // Drafts/operations retain their original base and identities, including
      // those attached to missing tasks. No matching by label is ever performed.
      await this.commit(records);
    });
  }

  async markUnavailable(workOrderId: number, reason: string): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const workOrder = await this.find(WORK_ORDERS, String(workOrderId));
      if (!workOrder) return;
      const tasks = await this.collection(TASKS)
        .query(Q.where('work_order_id', String(workOrderId)))
        .fetch();
      await this.commit([
        this.change(workOrder, {
          available: false,
          unavailable_reason: reason,
          availability_revision:
            Number(raw(workOrder, 'availability_revision')) + 1
        }),
        ...tasks.map((task) =>
          this.change(task, { available: false, unavailable_reason: reason })
        )
      ]);
    });
  }

  async ingestServerTask(
    workOrderId: number,
    task: OfflineTask
  ): Promise<void> {
    this.assertStorage();
    if (!Number.isSafeInteger(task.version) || task.version < 0)
      throw new OfflineError('INVALID_TASK');
    await this.database.write(async () => {
      const existing = await this.find(TASKS, String(task.id));
      if (!existing || raw(existing, 'work_order_id') !== String(workOrderId))
        return;
      if (json<OfflineTask>(existing).version > task.version) return;
      // Never revive an unavailable target from a late response or rebase drafts.
      await this.commit([
        this.change(existing, { payload: JSON.stringify(task) })
      ]);
    });
  }

  private async updateCanonicalWorkOrder(
    workOrderId: number,
    update: (snapshot: OfflineSnapshot) => OfflineSnapshot | null
  ): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(WORK_ORDERS, String(workOrderId));
      if (!row || !raw(row, 'available')) return;
      const tasks = await this.collection(TASKS)
        .query(
          Q.where('work_order_id', String(workOrderId)),
          Q.where('available', true)
        )
        .fetch();
      const assets = (
        await this.collection(ASSETS)
          .query(Q.where('id', Q.notEq('access')))
          .fetch()
      )
        .map((asset) => json<AssetCopy>(asset))
        .filter((copy) => copy.available && copy.refs.includes(workOrderId))
        .map((copy) => copy.asset);
      const next = update({
        ...json<OfflineSnapshot>(row),
        assets,
        tasks: tasks.map((task) => json<OfflineTask>(task))
      });
      if (!next) return;
      // Keep the previous complete copy if a connected response exceeds offline
      // capacity. The caller must distinguish server success from local refresh.
      assertSnapshot(next);
      await this.commit([
        this.change(row, {
          payload: JSON.stringify({ ...next, tasks: [], assets: [] })
        })
      ]);
    });
  }

  async ingestServerWorkOrder(workOrder: WorkOrder): Promise<void> {
    return this.updateCanonicalWorkOrder(workOrder.id, (snapshot) => {
      const previous = snapshot.workOrder as WorkOrder & { version?: number };
      const next = workOrder as WorkOrder & { version?: number };
      if (
        typeof previous.version === 'number' &&
        typeof next.version === 'number' &&
        previous.version > next.version
      )
        return null;
      return { ...snapshot, workOrder };
    });
  }

  async ingestServerComment(
    workOrderId: number,
    comment: Comment
  ): Promise<void> {
    return this.updateCanonicalWorkOrder(workOrderId, (snapshot) => {
      const index = snapshot.comments.findIndex(
        (existing) => existing.id === comment.id
      );
      const comments = snapshot.comments.slice();
      if (index >= 0) comments[index] = comment;
      else comments.push(comment);
      return { ...snapshot, comments };
    });
  }

  async removeServerComment(
    workOrderId: number,
    commentId: number
  ): Promise<void> {
    return this.updateCanonicalWorkOrder(workOrderId, (snapshot) => ({
      ...snapshot,
      comments: snapshot.comments.filter((comment) => comment.id !== commentId)
    }));
  }

  private identity() {
    const context = JSON.parse(this.contextKey);
    if (
      !Array.isArray(context) ||
      !Number.isSafeInteger(context[1]) ||
      !Number.isSafeInteger(context[2])
    )
      throw new OfflineError('INVALID_CONTEXT');
    return { companyId: context[1] as number, userId: context[2] as number };
  }

  private validateTaskInput(
    server: OfflineTask,
    value: string,
    field: TaskField
  ) {
    if (value.length > 255)
      throw new OfflineError(
        field === 'notes' ? 'NOTES_TOO_LONG' : 'TEXT_TOO_LONG'
      );
    if (field === 'notes') return;
    switch (server.taskBase.taskType) {
      case 'TEXT':
        return;
      case 'NUMBER':
      case 'METER':
        if (
          !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) ||
          !Number.isFinite(Number(value))
        )
          throw new OfflineError('INVALID_NUMBER');
        return;
      case 'SUBTASK':
        if (!['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETE'].includes(value))
          throw new OfflineError('INVALID_CHOICE');
        return;
      case 'INSPECTION':
        if (!['PASS', 'FLAG', 'FAIL'].includes(value))
          throw new OfflineError('INVALID_CHOICE');
        return;
      case 'MULTIPLE':
        if (!server.taskBase.options?.some((option) => option.label === value))
          throw new OfflineError('INVALID_CHOICE');
        return;
      default:
        throw new OfflineError('UNSUPPORTED_TASK');
    }
  }

  private async usableWorkOrder(workOrderId: number, editing = false) {
    const row = await this.find(WORK_ORDERS, String(workOrderId));
    if (!row || !raw(row, 'available'))
      throw new OfflineError('TARGET_UNAVAILABLE');
    if (editing && !json<OfflineSnapshot>(row).canEdit)
      throw new OfflineError('EDIT_FORBIDDEN');
    return row;
  }

  async storeWorkOrderCreationOptions(options: WorkOrderCreationOptions) {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(WORK_ORDER_OPTIONS, 'options');
      const fields = { payload: JSON.stringify(options) };
      await this.commit([
        row
          ? this.change(row, fields)
          : this.create(WORK_ORDER_OPTIONS, 'options', fields)
      ]);
    });
  }

  async hasWorkOrderCreationOptions(): Promise<boolean> {
    this.assertStorage();
    return (await this.collection(WORK_ORDER_OPTIONS).query().fetchCount()) > 0;
  }

  async getWorkOrderCreationOptions(): Promise<WorkOrderCreationOptions> {
    this.assertStorage();
    return this.database.read(async () => {
      const [row, authorization] = await Promise.all([
        this.find(WORK_ORDER_OPTIONS, 'options'),
        this.find(ASSETS, 'access')
      ]);
      const options: WorkOrderCreationOptions = row
        ? json<WorkOrderCreationOptions>(row)
        : { assets: [], locations: [], customFields: [] };
      const access = authorization && json<AssetAccess>(authorization);
      const deniedAt = access?.canRead ? access.lastDeniedAt : access?.observedAt;
      const catalogueTime = options.observedAt
        ? Date.parse(options.observedAt)
        : -Infinity;
      if (
        row && deniedAt && Date.parse(deniedAt) >= catalogueTime
      )
        return { ...options, assets: [] };
      if (row && !options.assets.length) return options;
      if (!row && !access?.canRead) return options;
      if (row) {
        // A downloaded list is already permission-filtered. An empty list is
        // authoritative, and older prepared projections must not add to it.
        const assetRows = await this.collection(ASSETS)
          .query(Q.where('id', Q.oneOf(options.assets.map(({ id }) => String(id)))))
          .fetch();
        const withdrawn = new Set(
          assetRows.map((assetRow) => json<AssetCopy>(assetRow))
            .filter((copy) => !copy.available && Date.parse(copy.observedAt) >= catalogueTime)
            .map(({ asset }) => asset.id)
        );
        return {
          ...options,
          assets: options.assets.filter(({ id }) => !withdrawn.has(id))
        };
      }
      const [rows, available] = await Promise.all([
        this.collection(ASSETS).query(Q.where('id', Q.notEq('access'))).fetch(),
        this.collection(WORK_ORDERS).query(Q.where('available', true)).fetchIds()
      ]);
      const copies = new Set(available.map(Number));
      const assets: WorkOrderCreationOptions['assets'] = [];
      for (const row of rows) {
        const { asset, refs, available, observedAt } = json<AssetCopy>(row);
        if (
          !available || !refs.some((id) => copies.has(id)) ||
          (deniedAt && Date.parse(observedAt) < Date.parse(deniedAt))
        ) continue;
        assets.push({
          id: asset.id,
          name: asset.name,
          customId: asset.customId,
          parentId: null,
          locationId: null
        });
      }
      return { ...options, assets };
    });
  }

  observeWorkOrderCreationOptions() {
    return combineLatest([
      this.collection(WORK_ORDER_OPTIONS).query().observeWithColumns(['payload']),
      this.collection(ASSETS).query().observeWithColumns(['payload']),
      this.collection(WORK_ORDERS).query().observeWithColumns(['available'])
    ]).pipe(switchMap(() => this.getWorkOrderCreationOptions()));
  }

  private async creationCopy(operationId: string) {
    const rows = await this.collection(WORK_ORDERS).query().fetch();
    return rows.find(
      (row) => json<StoredSnapshot>(row).creation?.operationId === operationId
    );
  }

  private localCreationSnapshot(
    input: WorkOrderCreationInput,
    options: WorkOrderCreationOptions | null,
    userId: number,
    creation: NonNullable<StoredSnapshot['creation']>,
    canView: boolean
  ): StoredSnapshot {
    const at = new Date(this.now()).toISOString();
    const workOrder: WorkOrder = {
      id: creation.localId,
      customId: '',
      title: input.title,
      description: input.description || '',
      priority: input.priority || 'NONE',
      dueDate: input.dueDate,
      estimatedStartDate: input.estimatedStartDate,
      estimatedDuration: input.estimatedDuration ?? 1,
      createdAt: at,
      createdBy: userId,
      updatedAt: at,
      updatedBy: userId,
      requiredSignature: !!input.requiredSignature,
      status: 'OPEN',
      timerStatusRevision: 0,
      archived: false,
      category: null,
      completedBy: null,
      completedOn: null,
      parentRequest: null,
      parentPreventiveMaintenance: null,
      signature: null,
      feedback: null,
      audioDescription: null,
      image: null,
      primaryUser: null,
      team: null,
      asset: options?.assets.find((item) => item.id === input.assetId),
      location: options?.locations.find((item) => item.id === input.locationId),
      files: [],
      assignedTo: [],
      customers: [],
      customFieldValues: input.customFields.flatMap((value) => {
        const field = options?.customFields.find(
          (item) => item.id === value.id
        );
        return field ? [{ customField: field, value: value.value }] : [];
      })
    };
    return {
      creation,
      workOrder,
      tasks: (input.tasks ?? []).map((task, index) => {
        const id = creation.taskIds[index];
        return {
          id,
          version: 0,
          value:
            task.taskType === 'SUBTASK'
              ? 'OPEN'
              : task.taskType === 'INSPECTION'
              ? 'FLAG'
              : '',
          notes: '',
          images: [],
          createdAt: at,
          createdBy: userId,
          updatedAt: at,
          updatedBy: userId,
          taskBase: {
            id,
            label: task.label,
            taskType: task.taskType,
            options: task.options?.map((label, optionId) => ({
              id: optionId,
              label
            }))
          }
        };
      }),
      comments: [],
      history: [],
      labors: [],
      preparedAt: at,
      complete: true,
      canEdit: canView,
      canComment: canView,
      timePermissions: canView
        ? options?.timePermissions ?? NO_TIME_PERMISSIONS
        : NO_TIME_PERMISSIONS,
      timerStatusRevision: 0,
      closure: {
        requiredFields: [],
        askFeedback: false,
        requiredSignature: !!input.requiredSignature,
        canChangeStatus: canView,
        canCaptureSignature: false,
        hasParts: false,
        hasCosts: false
      }
    };
  }

  async commitWorkOrderCreation(
    input: WorkOrderCreationInput,
    companyId: number,
    userId: number,
    previousId?: string,
    incomplete = false,
    canView = true
  ) {
    this.assertStorage();
    const options = incomplete
      ? null
      : await this.getWorkOrderCreationOptions();
    return this.database.write(async () => {
      const operationId = this.options.uuid();
      const previous = previousId && (await this.find(OPERATIONS, previousId));
      const draft =
        previousId && !previous && (await this.find(DRAFTS, previousId));
      if (previousId && !previous && !draft)
        throw new OfflineError('OPERATION_MISSING');
      let previousInput: WorkOrderCreationInput | undefined;
      if (previous) {
        const operation = this.operation(previous);
        if (
          operation.request.type !== 'CREATE_WORK_ORDER' ||
          !this.canAbandonKnownOperation(operation)
        )
          throw new OfflineError('RESULT_UNKNOWN');
        previousInput = operation.request.workOrderCreation;
      }
      if (
        draft &&
        !String(raw(draft, 'work_order_id')).startsWith(CREATION_PREFIX)
      )
        throw new OfflineError('OPERATION_MISSING');
      const prior = previous || draft;
      const existing = previous && (await this.creationCopy(previous.id));
      const copy = existing ? json<StoredSnapshot>(existing) : null;
      if (copy && incomplete) throw new OfflineError('INVALID_OFFLINE_REQUEST');
      if (
        copy && JSON.stringify(input.tasks ?? []) !== JSON.stringify(previousInput?.tasks ?? [])
      )
        throw new OfflineError('WORK_PENDING');
      const key = prior
        ? String(raw(prior, 'work_order_id'))
        : CREATION_PREFIX + operationId;
      if (utf8ByteLength(JSON.stringify(input)) > OFFLINE_LIMITS.snapshotBytes)
        throw new OfflineError('REQUEST_TOO_LARGE');
      const revision = await this.nextDraftRevision();
      const taskCount = input.tasks?.length ?? 0;
      const clock = revision.revision + (incomplete || copy ? 0 : taskCount);
      const taskItems = (input.tasks ?? []).reduce((count, task) => count + 2 + (task.options?.length ?? 0), 1);
      if (taskCount > OFFLINE_LIMITS.tasks || taskItems > OFFLINE_LIMITS.snapshotItems || !Number.isSafeInteger(clock))
        throw new OfflineError('REQUEST_TOO_LARGE');
      const snapshot = incomplete
        ? null
        : this.localCreationSnapshot(
            input,
            options,
            userId,
            {
              operationId,
              localId: copy?.creation.localId ?? -revision.revision,
              taskIds:
                copy?.creation.taskIds ??
                (input.tasks ?? []).map(
                  (_, index) => -revision.revision - index - 1
                )
            },
            canView
          );
      const creation = incomplete
        ? this.create(DRAFTS, operationId, {
            work_order_id: key,
            task_id: '',
            revision: revision.revision,
            payload: JSON.stringify(input)
          })
        : this.createOperation(
            {
              type: 'CREATE_WORK_ORDER',
              operationId,
              companyId,
              userId,
              occurredAt: new Date(this.now()).toISOString(),
              workOrderCreation: input
            },
            revision.revision,
            key
          );
      await this.commit([
        creation,
        this.clockChange({ ...revision, revision: clock }),
        ...(snapshot
          ? this.localCreationChanges(snapshot, existing || null)
          : []),
        ...(previous
          ? [
              this.change(previous, {
                status: 'ABANDONED',
                updated_at: this.now()
              })
            ]
          : []),
        ...(draft ? [draft.prepareDestroyPermanently()] : [])
      ]);
      return operationId;
    });
  }

  private localCreationChanges(
    snapshot: StoredSnapshot,
    existing: Model | null
  ) {
    const { tasks, ...payload } = snapshot;
    const removeAfterOperationId = existing
      ? json<StoredSnapshot>(existing).removeAfterOperationId
      : undefined;
    const fields = {
      payload: JSON.stringify({ ...payload, tasks: [], removeAfterOperationId }),
      prepared_at: snapshot.preparedAt,
      available: true,
      unavailable_reason: null,
      availability_revision: 0
    };
    const id = String(snapshot.workOrder.id);
    return existing
      ? [this.change(existing, fields)]
      : [
          this.create(WORK_ORDERS, id, fields),
          ...tasks.map((task) =>
            this.create(TASKS, String(task.id), {
              work_order_id: id,
              payload: JSON.stringify(task),
              available: true,
              unavailable_reason: null
            })
          )
        ];
  }

  async pendingLocalCreations(): Promise<LocalOperation[]> {
    this.assertStorage();
    const copies = await this.getPreparedWorkOrderSummaries();
    const operations = await Promise.all(
      copies
        .filter(
          (copy) =>
            copy.id < 0 &&
            copy.creation &&
            copy.unavailableReason !== 'TARGET_NOT_FOUND'
        )
        .map((copy) => this.getOperation(copy.creation.operationId))
    );
    return operations.filter((op) => op?.status === 'APPLIED');
  }

  async createdCopyOperationId(
    workOrderId: number
  ): Promise<string | undefined> {
    const row = await this.find(WORK_ORDERS, String(workOrderId));
    return row ? json<StoredSnapshot>(row).creation?.operationId : undefined;
  }

  async markLocalCreationUnavailable(operationId: string, reason: string) {
    const row = await this.creationCopy(operationId);
    if (
      row &&
      Number(row.id) < 0 &&
      (raw(row, 'available') || raw(row, 'unavailable_reason') !== reason)
    )
      await this.markUnavailable(Number(row.id), reason);
  }

  async bindLocalCreation(
    operationId: string,
    snapshot: OfflineSnapshot,
    allowed: () => boolean
  ): Promise<boolean> {
    this.assertStorage();
    assertSnapshot(snapshot);
    return this.database.write(async () => {
      const copy = await this.creationCopy(operationId);
      const receipt = (await this.getOperation(operationId))?.receipt;
      const binding = receipt?.createdWorkOrder;
      if (!copy || Number(copy.id) > 0 || !allowed()) return false;
      const { creation, removeAfterOperationId } = json<StoredSnapshot>(copy);
      const id = snapshot.workOrder.id;
      const bindings = binding?.tasks ?? [];
      if (
        receipt?.status !== 'APPLIED' ||
        binding?.id !== id ||
        bindings.length !== creation.taskIds.length ||
        new Set(bindings.map((task) => task.id)).size !== bindings.length ||
        bindings.some(
          (task) =>
            !Number.isSafeInteger(task.id) ||
            task.id <= 0 ||
            !Number.isSafeInteger(task.version) ||
            task.version < 0
        )
      )
        throw new OfflineError('INVALID_RECEIPT');
      const key = String(id);
      const oldKey = copy.id;
      const oldRows = (table: string) =>
        this.collection(table).query(Q.where('work_order_id', oldKey)).fetch();
      const [operations, drafts, tasks, files, canonical] = await Promise.all([
        oldRows(OPERATIONS),
        oldRows(DRAFTS),
        oldRows(TASKS),
        this.collection(FILES).query().fetch(),
        this.find(WORK_ORDERS, key)
      ]);
      if (await this.find('offline_cleanup', key))
        throw new OfflineError('WORK_PENDING');
      const previousSnapshot = canonical
        ? json<StoredSnapshot>(canonical)
        : null;
      if (
        previousSnapshot?.creation &&
        previousSnapshot.creation.operationId !== operationId
      )
        throw new OfflineError('TARGET_MISMATCH');
      const taskByAlias = new Map(
        creation.taskIds.map((alias, index) => [alias, bindings[index]])
      );
      const taskIdFor = (alias: number) => {
        const task = taskByAlias.get(alias);
        if (!task) throw new OfflineError('TASK_IDENTITY');
        return task;
      };
      const requests = operations.map((row) => {
        const operation = this.operation(row);
        if (
          operation.attemptCount ||
          operation.request.workOrderId !== Number(oldKey)
        )
          throw new OfflineError('RESULT_UNKNOWN');
        const request = {
          ...operation.request,
          workOrderId: id
        } as OperationRequest;
        if ('taskId' in request && request.taskId != null) {
          const task = taskIdFor(request.taskId);
          request.taskId = task.id;
          if (isTaskOperation(request)) request.baseVersion = task.version;
        }
        if (request.type === 'STOP_TIMER' && request.time.startOperation)
          request.time = {
            ...request.time,
            startOperation: { ...request.time.startOperation, workOrderId: id }
          };
        return { row, request };
      });
      const movedDrafts = [];
      for (const row of drafts) {
        const draft = json<
          | TaskDraft
          | AttachmentDraft
          | TimerDraft
          | ManualTimeDraft
          | StatusDraft
          | CommentDraft
        >(row);
        draft.workOrderId = id;
        if ('taskId' in draft && draft.taskId != null) {
          const task = taskIdFor(draft.taskId);
          draft.taskId = task.id;
          if ('baseVersion' in draft) draft.baseVersion = task.version;
        }
        switch ('kind' in draft ? draft.kind : undefined) {
          case 'COMMENT':
            draft.id = commentDraftId(id);
            break;
          case 'ATTACHMENTS':
            draft.id = attachmentDraftId(id, (draft as AttachmentDraft).taskId);
            break;
          case 'TIMER':
            draft.id = timerDraftId(id);
            break;
          case 'MANUAL_TIME':
            draft.id = manualTimeDraftId(id);
            break;
          case 'STATUS':
            draft.id = statusDraftId(id);
            break;
          default:
            draft.id = draftId(
              (draft as TaskDraft).taskId,
              (draft as TaskDraft).field
            );
        }
        if (await this.find(DRAFTS, draft.id))
          throw new OfflineError('WORK_PENDING');
        movedDrafts.push({ row, draft });
      }
      const movedFiles = files.flatMap((row) => {
        const file = json<LocalFile>(row);
        if (
          file.importWorkOrderId !== Number(oldKey) &&
          !file.workOrderIds.includes(Number(oldKey))
        )
          return [];
        file.workOrderIds = file.workOrderIds.map((ref) =>
          ref === Number(oldKey) ? id : ref
        );
        if (file.importWorkOrderId === Number(oldKey)) {
          file.importWorkOrderId = id;
          if (file.target?.kind === 'TASK')
            file.target.taskId = taskIdFor(file.target.taskId).id;
        }
        return [{ row, file }];
      });
      const canonicalTasks = new Map(
        snapshot.tasks.map((task) => [task.id, { task, available: true }])
      );
      for (const row of tasks) {
        const previous = json<OfflineTask>(row);
        const task = taskIdFor(previous.id);
        if (!canonicalTasks.has(task.id))
          canonicalTasks.set(task.id, {
            task: { ...previous, ...task },
            available: false
          });
      }
      const existingTasks = new Map(
        (
          await this.collection(TASKS)
            .query(Q.where('work_order_id', key))
            .fetch()
        ).map((row) => [Number(row.id), row])
      );
      for (const taskId of canonicalTasks.keys()) {
        if (
          !existingTasks.has(taskId) &&
          (await this.find(TASKS, String(taskId)))
        )
          throw new OfflineError('TASK_IDENTITY');
      }
      if (!allowed()) return false;
      const workOrderFields = {
        payload: JSON.stringify({
          ...snapshot,
          creation: { ...creation, prepared: !!canonical },
          keepCompletedCopy: previousSnapshot?.keepCompletedCopy,
          removeAfterOperationId:
            removeAfterOperationId ?? previousSnapshot?.removeAfterOperationId,
          tasks: [],
          assets: []
        }),
        prepared_at: snapshot.preparedAt,
        available: true,
        unavailable_reason: null,
        availability_revision: Number(
          canonical ? raw(canonical, 'availability_revision') : 0
        )
      };
      // Only requests with zero attempts can be retargeted. Move their rows
      // together with drafts, file references and the canonical projection.
      const records = [
        ...(await this.snapshotFileChanges(snapshot)),
        ...(await this.snapshotAssetChanges(snapshot)),
        canonical
          ? this.change(canonical, workOrderFields)
          : this.create(WORK_ORDERS, key, workOrderFields),
        ...[...canonicalTasks.values()].map(({ task, available }) => {
          const existing = existingTasks.get(task.id);
          existingTasks.delete(task.id);
          const previous = existing ? json<OfflineTask>(existing) : null;
          const fields = {
            work_order_id: key,
            payload: JSON.stringify(
              previous && previous.version > task.version ? previous : task
            ),
            available,
            unavailable_reason: available ? null : 'TARGET_NOT_FOUND'
          };
          return existing
            ? this.change(existing, fields)
            : this.create(TASKS, String(task.id), fields);
        }),
        ...[...existingTasks.values()].map((row) =>
          this.change(row, {
            available: false,
            unavailable_reason: 'TARGET_NOT_FOUND'
          })
        ),
        ...requests.map(({ row, request }) =>
          this.change(row, {
            work_order_id: key,
            task_id:
              'taskId' in request && request.taskId != null
                ? String(request.taskId)
                : '',
            request: JSON.stringify(request)
          })
        ),
        ...movedDrafts.flatMap(({ row, draft }) => [
          this.create(DRAFTS, draft.id, {
            work_order_id: key,
            task_id:
              'taskId' in draft && draft.taskId != null
                ? String(draft.taskId)
                : '',
            revision: draft.revision,
            payload: JSON.stringify(draft)
          }),
          row.prepareDestroyPermanently()
        ]),
        ...movedFiles.map(({ row, file }) =>
          this.change(row, { payload: JSON.stringify(file) })
        ),
        ...tasks.map((row) => row.prepareDestroyPermanently()),
        copy.prepareDestroyPermanently()
      ];
      await this.commit(records);
      return true;
    });
  }

  observeWorkOrderCreations() {
    const filter = Q.where('work_order_id', Q.like(CREATION_PREFIX + '%'));
    return combineLatest([
      this.collection(DRAFTS)
        .query(filter)
        .observeWithColumns(['payload', 'revision']),
      this.collection(OPERATIONS)
        .query(filter, Q.where('status', Q.notEq('ABANDONED')))
        .observeWithColumns(['status', 'receipt', 'attempt_count']),
      this.observePreparedWorkOrderSummaries()
    ]).pipe(
      map(([drafts, rows, copies]): LocalWorkOrderCreation[] => {
        const localIds = new Map(
          copies
            .filter((copy) => copy.creation)
            .map((copy) => [copy.creation.operationId, copy.id])
        );
        const records = [
          ...drafts.map((row) => ({
            revision: Number(raw(row, 'revision')),
            item: {
              id: row.id,
              input: json<WorkOrderCreationInput>(row),
              status: 'DRAFT' as const,
              attemptCount: 0
            }
          })),
          ...rows.flatMap((row) => {
            const operation = this.operation(row);
            if (operation.request.type !== 'CREATE_WORK_ORDER') return [];
            return [
              {
                revision: Number(raw(row, 'submitted_revision')),
                item: {
                  id: operation.id,
                  localId: localIds.get(operation.id),
                  input: operation.request.workOrderCreation,
                  status: operation.status,
                  receipt: operation.receipt,
                  attemptCount: operation.attemptCount
                }
              }
            ];
          })
        ];
        let confirmed = 0;
        return records
          .sort((a, b) => b.revision - a.revision)
          .map(({ item }) => item)
          .filter(
            (item) =>
              item.status !== 'APPLIED' || item.localId < 0 || ++confirmed <= 25
          );
      })
    );
  }

  private createOperation(
    request: OperationRequest,
    revision: number,
    key = String(request.workOrderId)
  ) {
    if (utf8ByteLength(JSON.stringify(request)) > OFFLINE_LIMITS.snapshotBytes)
      throw new OfflineError('REQUEST_TOO_LARGE');
    const now = this.now();
    return this.create(OPERATIONS, request.operationId, {
      work_order_id: key,
      task_id:
        'taskId' in request && request.taskId != null
          ? String(request.taskId)
          : '',
      request: JSON.stringify(request),
      status: 'QUEUED',
      attempt_count: 0,
      receipt: null,
      created_at: now,
      updated_at: now,
      submitted_revision: revision,
      server_comment_id: null,
      snapshot_confirmed: false
    });
  }

  private async timeRows(workOrderId: number) {
    return (
      await this.collection(OPERATIONS)
        .query(
          Q.where('work_order_id', String(workOrderId)),
          Q.sortBy('created_at', Q.asc)
        )
        .fetch()
    )
      .filter((row) => isTimeOperation(this.operation(row).request))
      .sort((a, b) => {
        const revision =
          Number(raw(a, 'submitted_revision') || 0) -
          Number(raw(b, 'submitted_revision') || 0);
        if (revision) return revision;
        const ar = this.operation(a).request,
          br = this.operation(b).request;
        // A reviewed closed pair consumes one draft revision. Its STOP is the chain tail.
        if (
          ar.type === 'STOP_TIMER' &&
          ar.time.startOperation?.operationId === b.id
        )
          return 1;
        if (
          br.type === 'STOP_TIMER' &&
          br.time.startOperation?.operationId === a.id
        )
          return -1;
        return Number(raw(a, 'created_at')) - Number(raw(b, 'created_at'));
      });
  }

  private primaryLabor(snapshot: OfflineSnapshot): OfflineLabor | undefined {
    const matching = (snapshot.labors || []).filter(
      (labor) => labor.logged && labor.assignedTo?.id === this.identity().userId
    );
    if (matching.length > 1) throw new OfflineError('TIMER_AMBIGUOUS');
    return matching[0];
  }

  private async statusOperations(
    workOrderId: number
  ): Promise<LocalOperation[]> {
    return (
      await this.collection(OPERATIONS)
        .query(Q.where('work_order_id', String(workOrderId)))
        .fetch()
    )
      .map((row) => this.operation(row))
      .filter(
        (op) => isStatusOperation(op.request) && op.status !== 'ABANDONED'
      )
      .sort((a, b) => (a.submittedRevision || 0) - (b.submittedRevision || 0));
  }

  private async statusPredecessor(workOrderId: number, serverRevision: number) {
    const previous = (await this.statusOperations(workOrderId)).slice(-1)[0];
    if (!previous) return undefined;
    if (
      previous.status === 'APPLIED' &&
      previous.receipt?.statusResult &&
      serverRevision > previous.receipt.statusResult.revision
    )
      return undefined;
    return previous;
  }

  private async statusTimerRuns(
    snapshot: OfflineSnapshot,
    capturedRuns?: { laborId: number; timerRunId: string }[],
    knownOperations?: LocalOperation[]
  ): Promise<{ laborId: number; timerRunId: string }[]> {
    const operations =
      knownOperations ||
      (
        await this.collection(OPERATIONS)
          .query(Q.where('work_order_id', String(snapshot.workOrder.id)))
          .fetch()
      ).map((row) => this.operation(row));
    const initial =
      capturedRuns ??
      (snapshot.labors || [])
        .filter(
          (labor) =>
            labor.logged && labor.status === 'RUNNING' && labor.timerRunId
        )
        .map((labor) => ({ laborId: labor.id, timerRunId: labor.timerRunId! }));
    const runs = new Map(initial.map((run) => [run.laborId, { ...run }]));
    for (const op of operations
      .filter((op) => op.status === 'APPLIED')
      .sort(
        (a, b) => (a.submittedRevision || 0) - (b.submittedRevision || 0)
      )) {
      const result = op.receipt?.timeResult;
      if (
        op.request.type === 'START_TIMER' &&
        result?.timerRunId &&
        !result.closedWithoutActivation &&
        op.receipt?.visibility !== 'LABOR_DELETED' &&
        op.receipt?.visibility !== 'WORK_ORDER_UNAVAILABLE'
      ) {
        const canonical = snapshot.labors?.find(
          (labor) => labor.id === result.laborId
        );
        if (
          (!canonical && !op.snapshotConfirmed) ||
          (canonical && canonical.version < result.laborVersion)
        )
          runs.set(result.laborId, {
            laborId: result.laborId,
            timerRunId: result.timerRunId
          });
      }
      if (
        op.request.type === 'STOP_TIMER' &&
        result?.timerRunId &&
        runs.get(result.laborId)?.timerRunId === result.timerRunId
      )
        runs.delete(result.laborId);
      for (const stopped of op.receipt?.statusResult?.stoppedTimerRuns || [])
        if (runs.get(stopped.laborId)?.timerRunId === stopped.timerRunId)
          runs.delete(stopped.laborId);
    }
    return [...runs.values()].sort((a, b) => a.laborId - b.laborId);
  }

  private async closureChecks(
    snapshot: OfflineSnapshot,
    knownOperations?: LocalOperation[]
  ): Promise<ClosureCheck[]> {
    const required = snapshot.closure?.requiredFields || [];
    if (!required.length) return [];
    const operations =
      knownOperations ||
      (
        await this.collection(OPERATIONS)
          .query(Q.where('work_order_id', String(snapshot.workOrder.id)))
          .fetch()
      ).map((row) => this.operation(row));
    const active = operations.filter((operation) =>
      ACTIVE.includes(operation.status)
    );
    const nonempty = (value: unknown) => value != null && String(value) !== '';
    const visible = (operation: LocalOperation) =>
      ![
        'COMMENT_DELETED',
        'FILE_DELETED',
        'LABOR_DELETED',
        'TARGET_UNAVAILABLE',
        'WORK_ORDER_UNAVAILABLE'
      ].includes(operation.receipt?.visibility || '');
    const checks: ClosureCheck[] = [];
    if (required.includes('completeFiles')) {
      const hasFiles =
        !!snapshot.workOrder.files?.length ||
        snapshot.comments.some((comment) => !!comment.files?.length);
      const isAttachment = (operation: LocalOperation) =>
        (operation.request.type === 'CREATE_COMMENT' &&
          !!operation.request.fileTransferIds?.length) ||
        (operation.request.type === 'UPDATE_WORK_ORDER_ATTACHMENTS' &&
          operation.request.addTransferIds.length > 0);
      const confirmed = operations.some(
        (operation) =>
          operation.status === 'APPLIED' &&
          visible(operation) &&
          isAttachment(operation) &&
          (operation.request.type === 'CREATE_COMMENT'
            ? operation.serverCommentId == null
            : !operation.snapshotConfirmed)
      );
      const awaiting = active.some(
        (operation) =>
          isAttachment(operation) &&
          transferIds(operation.request).every((id) => {
            const transfer = operations.find(
              (candidate) => candidate.id === id
            );
            return (
              transfer?.request.type === 'UPLOAD_FILE' &&
              visible(transfer) &&
              (ACTIVE.includes(transfer.status) ||
                transfer.status === 'APPLIED')
            );
          })
      );
      checks.push({
        field: 'completeFiles',
        labelKey: 'files',
        messageKey: 'required_files_on_completion',
        state:
          hasFiles || confirmed ? 'satisfied' : awaiting ? 'pending' : 'missing'
      });
    }
    if (required.includes('completeTasks')) {
      const tasks = (
        await this.collection(TASKS)
          .query(
            Q.where('work_order_id', String(snapshot.workOrder.id)),
            Q.where('available', true)
          )
          .fetch()
      ).map((row) => json<OfflineTask>(row));
      let pending = false,
        missing = false;
      for (const task of tasks) {
        const next = active
          .filter(
            (operation) =>
              operation.request.type === 'SET_TASK_VALUE' &&
              operation.request.taskId === task.id
          )
          .sort(
            (a, b) => (a.submittedRevision || 0) - (b.submittedRevision || 0)
          )
          .slice(-1)[0];
        if (next && next.request.type === 'SET_TASK_VALUE') {
          if (nonempty(next.request.value)) pending = true;
          else missing = true;
        } else if (!nonempty(task.value)) missing = true;
      }
      checks.push({
        field: 'completeTasks',
        labelKey: 'tasks',
        messageKey: 'required_tasks_on_completion',
        state: missing ? 'missing' : pending ? 'pending' : 'satisfied'
      });
    }
    if (required.includes('completeTime')) {
      const hasTime = snapshot.labors?.some((labor) => labor.duration > 0);
      const confirmed = operations.some((operation) => {
        const result = operation.receipt?.timeResult;
        return (
          operation.status === 'APPLIED' &&
          visible(operation) &&
          !operation.snapshotConfirmed &&
          (operation.request.type === 'STOP_TIMER' ||
            operation.request.type === 'CREATE_MANUAL_TIME') &&
          result &&
          result.durationAdded > 0 &&
          !snapshot.labors?.some(
            (labor) =>
              labor.id === result.laborId &&
              labor.version >= result.laborVersion
          )
        );
      });
      const awaiting = active.some((operation) => {
        if (
          operation.request.type !== 'STOP_TIMER' &&
          operation.request.type !== 'CREATE_MANUAL_TIME'
        )
          return false;
        const time = operation.request.time;
        return (
          Number.isFinite(Date.parse(time.startedAt)) &&
          !!time.endedAt &&
          Number.isFinite(Date.parse(time.endedAt)) &&
          Math.floor(
            (Date.parse(time.endedAt) - Date.parse(time.startedAt)) / 1000
          ) > 0
        );
      });
      checks.push({
        field: 'completeTime',
        labelKey: 'time',
        messageKey: 'required_labor_on_completion',
        state:
          hasTime || confirmed ? 'satisfied' : awaiting ? 'pending' : 'missing'
      });
    }
    if (required.includes('completeParts'))
      checks.push({
        field: 'completeParts',
        labelKey: 'parts',
        messageKey: 'required_part_on_completion',
        state: snapshot.closure?.hasParts ? 'satisfied' : 'missing'
      });
    if (required.includes('completeCost'))
      checks.push({
        field: 'completeCost',
        labelKey: 'costs',
        messageKey: 'required_cost_on_completion',
        state: snapshot.closure?.hasCosts ? 'satisfied' : 'missing'
      });
    return checks;
  }

  private async statusSnapshot(row: Model) {
    const snapshot = json<OfflineSnapshot>(row);
    if (snapshot.workOrder.id > 0)
      return { snapshot, completionRulesAvailable: !!snapshot.closure };
    const options = await this.find(WORK_ORDER_OPTIONS, 'options');
    const rules = options
      ? json<WorkOrderCreationOptions>(options).closure
      : null;
    if (!rules || !validClosureRequirements(rules))
      return { snapshot, completionRulesAvailable: false };
    snapshot.closure = {
      ...rules,
      requiredSignature: snapshot.workOrder.requiredSignature,
      canChangeStatus: snapshot.canEdit && rules.canChangeStatus,
      canCaptureSignature: snapshot.canEdit && rules.canCaptureSignature
    };
    return { snapshot, completionRulesAvailable: true };
  }

  async getStatusView(workOrderId: number): Promise<OfflineStatusView> {
    this.assertStorage();
    return this.database.read(async () => {
      const row = await this.find(WORK_ORDERS, String(workOrderId));
      const available = !!row && !!raw(row, 'available');
      const observed = available ? await this.statusSnapshot(row!) : null;
      const snapshot = observed?.snapshot;
      const draft = available
        ? await this.find(DRAFTS, statusDraftId(workOrderId))
        : null;
      const operations = available
        ? await this.statusOperations(workOrderId)
        : [];
      for (const op of operations)
        op.blockedReason = await this.statusBlockedReason(op);
      return {
        available,
        unavailableReason: available
          ? null
          : String(
              (row && raw(row, 'unavailable_reason')) || 'TARGET_UNAVAILABLE'
            ),
        closure: snapshot?.closure || null,
        completionRulesAvailable: !!observed?.completionRulesAvailable,
        closureChecks: snapshot ? await this.closureChecks(snapshot) : [],
        serverRevision: snapshot?.timerStatusRevision || 0,
        serverStatus: snapshot?.workOrder.status || null,
        activeTimerRuns: snapshot ? await this.statusTimerRuns(snapshot) : [],
        draft: draft ? json<StatusDraft>(draft) : null,
        operations
      };
    });
  }

  observeStatus(workOrderId: number) {
    const work = this.changes();
    if (workOrderId > 0)
      return work.pipe(switchMap(() => this.getStatusView(workOrderId)));
    return merge(
      work,
      this.collection(WORK_ORDER_OPTIONS).query().observeWithColumns(['payload'])
    ).pipe(switchMap(() => this.getStatusView(workOrderId)));
  }

  private async statusInput(
    workOrderId: number,
    input: StatusInput,
    expectedRevision?: number | null
  ) {
    const { snapshot, completionRulesAvailable } = await this.statusSnapshot(
      await this.usableWorkOrder(workOrderId, true)
    );
    if (input.status === 'COMPLETE' && !completionRulesAvailable)
      throw new OfflineError('STATUS_PREPARATION_REQUIRED');
    if (!snapshot.closure)
      throw new OfflineError('STATUS_PREPARATION_REQUIRED');
    if (!snapshot.closure.canChangeStatus)
      throw new OfflineError('EDIT_FORBIDDEN');
    if (!['OPEN', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETE'].includes(input.status))
      throw new OfflineError('INVALID_VALUE');
    const row = await this.find(DRAFTS, statusDraftId(workOrderId));
    const old = row ? json<StatusDraft>(row) : null;
    if (old && old.status !== input.status)
      throw new OfflineError('STATUS_WORK_PENDING');
    if (
      expectedRevision !== undefined &&
      (old?.revision ?? null) !== expectedRevision
    )
      throw new OfflineError('DRAFT_CHANGED');
    const previous = old
      ? undefined
      : await this.statusPredecessor(
          workOrderId,
          snapshot.timerStatusRevision || 0
        );
    const clock = await this.nextDraftRevision();
    const draft: StatusDraft = {
      ...input,
      id: statusDraftId(workOrderId),
      kind: 'STATUS',
      workOrderId,
      revision: clock.revision,
      baseRevision:
        old?.baseRevision ??
        (previous && isStatusOperation(previous.request)
          ? previous.request.statusChange.baseRevision
          : snapshot.timerStatusRevision || 0),
      predecessorOperationId: old?.predecessorOperationId || previous?.id,
      activeTimerRuns: old
        ? old.activeTimerRuns
        : await this.statusTimerRuns(snapshot),
      updatedAt: this.now()
    };
    return { snapshot, draft, row, clock };
  }

  async saveStatusDraft(
    workOrderId: number,
    input: StatusInput,
    expectedRevision?: number | null
  ): Promise<StatusDraft> {
    this.assertStorage();
    return this.database.write(async () => {
      const { draft, clock, row } = await this.statusInput(
        workOrderId,
        input,
        expectedRevision
      );
      const fields = {
        work_order_id: String(workOrderId),
        task_id: '',
        payload: JSON.stringify(draft),
        revision: draft.revision
      };
      await this.commit([
        this.clockChange(clock),
        row ? this.change(row, fields) : this.create(DRAFTS, draft.id, fields)
      ]);
      return draft;
    });
  }

  private async timeFollowsStatus(
    operation: LocalOperation | null,
    statusId: string
  ): Promise<boolean> {
    if (!operation || !isTimeOperation(operation.request)) return false;
    const time =
      operation.request.time.startOperation?.time || operation.request.time;
    let predecessor = time.statusPredecessorOperationId;
    const seen = new Set<string>();
    while (predecessor && !seen.has(predecessor)) {
      if (predecessor === statusId) return true;
      seen.add(predecessor);
      const previous = await this.getOperation(predecessor);
      predecessor =
        previous && isStatusOperation(previous.request)
          ? previous.request.predecessorOperationId
          : undefined;
    }
    return false;
  }

  private async statusBlockedReason(
    operation: LocalOperation
  ): Promise<string | undefined> {
    if (!isStatusOperation(operation.request)) return undefined;
    if (operation.status === 'APPLIED') return undefined;
    const request = operation.request;
    const dependencies = [
      ...request.statusChange.dependencyOperationIds,
      ...(request.predecessorOperationId
        ? [request.predecessorOperationId]
        : [])
    ];
    for (const id of dependencies) {
      const previous = await this.getOperation(id);
      if (
        !previous ||
        ['CONFLICT', 'REJECTED', 'ABANDONED'].includes(previous.status)
      )
        return 'STATUS_DEPENDENCY_FAILED';
      if (previous.status !== 'APPLIED') return 'STATUS_DEPENDENCY_PENDING';
    }
    // An attempted immutable request must be reconciled even if new drafts appeared afterwards.
    if (operation.attemptCount > 0) return undefined;
    if (request.statusChange.status === 'COMPLETE') {
      const drafts = await this.collection(DRAFTS)
        .query(Q.where('work_order_id', String(request.workOrderId)))
        .fetch();
      if (drafts.length) return 'STATUS_NEW_WORK';
      const rows = await this.collection(OPERATIONS)
        .query(Q.where('work_order_id', String(request.workOrderId)))
        .fetch();
      if (
        rows.some((row) => {
          const next = this.operation(row);
          return (
            next.id !== operation.id &&
            next.status !== 'ABANDONED' &&
            !isStatusOperation(next.request) &&
            (next.submittedRevision || 0) > (operation.submittedRevision || 0)
          );
        })
      )
        return 'STATUS_NEW_WORK';
    }
    if (request.statusChange.status !== 'IN_PROGRESS') {
      const time = await this.readTimeView(request.workOrderId);
      if (time.activePeriod) {
        const start = time.activePeriod.startOperationId
          ? await this.getOperation(time.activePeriod.startOperationId)
          : null;
        if (!(await this.timeFollowsStatus(start, operation.id)))
          return 'STATUS_TIMER_ACTIVE';
      }
      // A newly submitted STOP cannot be silently inserted into a frozen request.
      for (const op of time.operations) {
        if (
          op.request.type === 'STOP_TIMER' &&
          op.status !== 'ABANDONED' &&
          !request.statusChange.dependencyOperationIds.includes(op.id) &&
          (op.submittedRevision || 0) > (operation.submittedRevision || 0) &&
          !(await this.timeFollowsStatus(op, operation.id))
        )
          return 'STATUS_NEW_WORK';
      }
    }
    return undefined;
  }

  async canSendStatusOperation(operation: LocalOperation): Promise<boolean> {
    if (!isStatusOperation(operation.request)) return true;
    if (operation.attemptCount > 0) return true;
    const row = await this.find(
      WORK_ORDERS,
      String(operation.request.workOrderId)
    );
    return (
      !!row &&
      !!raw(row, 'available') &&
      !!json<OfflineSnapshot>(row).closure?.canChangeStatus &&
      !(await this.statusBlockedReason(operation))
    );
  }

  async submitStatusDraft(
    workOrderId: number,
    expectedRevision: number | null,
    input?: StatusInput,
    removeAfterSync = false
  ): Promise<LocalOperation> {
    this.assertStorage();
    return this.database.write(async () => {
      const saved =
        !input && (await this.find(DRAFTS, statusDraftId(workOrderId)));
      if (
        !input &&
        (!saved || Number(raw(saved, 'revision')) !== expectedRevision)
      )
        throw new OfflineError('DRAFT_CHANGED');
      const { snapshot, draft, row, clock } = await this.statusInput(
        workOrderId,
        input || json<StatusDraft>(saved),
        expectedRevision
      );
      const time = await this.readTimeView(workOrderId);
      if (
        draft.status !== 'IN_PROGRESS' &&
        (time.activePeriod || time.serverTimer)
      )
        throw new OfflineError('STATUS_TIMER_ACTIVE');
      const rows = await this.collection(OPERATIONS)
        .query(Q.where('work_order_id', String(workOrderId)))
        .fetch();
      const operations = rows.map((item) => this.operation(item));
      if (draft.status === 'COMPLETE') {
        if (
          operations.some(
            (operation) =>
              isStatusOperation(operation.request) &&
              operation.request.statusChange.status === 'COMPLETE' &&
              UNRESOLVED.includes(operation.status)
          )
        )
          throw new OfflineError('PREVIOUS_OPERATION');
        const drafts = await this.collection(DRAFTS)
          .query(Q.where('work_order_id', String(workOrderId)))
          .fetch();
        if (drafts.some((item) => item.id !== row?.id))
          throw new OfflineError('STATUS_WORK_PENDING');
        if (
          operations.some((op) => ['CONFLICT', 'REJECTED'].includes(op.status))
        )
          throw new OfflineError('STATUS_DEPENDENCY_FAILED');
        const missing = (await this.closureChecks(snapshot, operations)).find(
          (check) => check.state === 'missing'
        );
        if (missing) throw new OfflineError(missing.messageKey);
        if (snapshot.closure.askFeedback && !draft.feedback?.trim())
          throw new OfflineError('STATUS_FEEDBACK_REQUIRED');
        if (snapshot.closure.requiredSignature && !draft.signature)
          throw new OfflineError('STATUS_SIGNATURE_REQUIRED');
        if (draft.signature && !snapshot.closure.canCaptureSignature)
          throw new OfflineError('STATUS_SIGNATURE_FORBIDDEN');
      }
      const dependencies = operations
        .filter(
          (op) =>
            op.status !== 'ABANDONED' &&
            (draft.status === 'COMPLETE'
              ? UNRESOLVED.includes(op.status)
              : draft.status !== 'IN_PROGRESS' &&
                op.request.type === 'STOP_TIMER')
        )
        .map((op) => op.id);
      if (!Array.isArray(draft.activeTimerRuns))
        throw new OfflineError('STATUS_PREPARATION_REQUIRED');
      const runs = await this.statusTimerRuns(
        snapshot,
        draft.activeTimerRuns,
        operations
      );
      const request: StatusOperation = {
        ...this.identity(),
        operationId: this.options.uuid(),
        workOrderId,
        occurredAt: new Date(this.now()).toISOString(),
        type: 'CHANGE_WORK_ORDER_STATUS',
        ...(draft.predecessorOperationId
          ? { predecessorOperationId: draft.predecessorOperationId }
          : {}),
        statusChange: {
          status: draft.status,
          baseRevision: draft.baseRevision,
          ...(draft.status === 'COMPLETE'
            ? {
                feedback: draft.feedback ?? null,
                signature: draft.signature || null
              }
            : {}),
          activeTimerRuns: runs,
          dependencyOperationIds: [...new Set(dependencies)]
        }
      };
      const copy = await this.find(WORK_ORDERS, String(workOrderId));
      const stored = copy ? json<StoredSnapshot>(copy) : null;
      const removeAfterOperationId =
        draft.status === 'COMPLETE' && removeAfterSync
          ? request.operationId
          : undefined;
      const operation = this.createOperation(request, draft.revision);
      await this.commit([
        operation,
        this.clockChange(clock),
        ...(row ? [row.prepareDestroyPermanently()] : []),
        ...(copy &&
        stored &&
        stored.removeAfterOperationId !== removeAfterOperationId
          ? [
              this.change(copy, {
                payload: JSON.stringify({ ...stored, removeAfterOperationId })
              })
            ]
          : [])
      ]);
      return this.operation(operation);
    });
  }

  abandonStatusDraft(workOrderId: number, revision: number) {
    return this.abandonDraftRow(statusDraftId(workOrderId), revision);
  }

  async reviewStatusOperation(
    operationId: string,
    expectedDraftRevision: number | null,
    expectedServerRevision: number,
    expectedActiveTimerRuns?: { laborId: number; timerRunId: string }[]
  ): Promise<StatusDraft> {
    this.assertStorage();
    return this.database.write(async () => {
      const row = await this.find(OPERATIONS, operationId);
      if (!row) throw new OfflineError('OPERATION_MISSING');
      const op = this.operation(row);
      if (!isStatusOperation(op.request))
        throw new OfflineError('INVALID_VALUE');
      if (!this.canAbandonKnownOperation(op))
        throw new OfflineError('RESULT_UNKNOWN');
      const snapshot = json<OfflineSnapshot>(
        await this.usableWorkOrder(op.request.workOrderId, true)
      );
      if (snapshot.timerStatusRevision !== expectedServerRevision)
        throw new OfflineError('SERVER_CHANGED');
      if (!expectedActiveTimerRuns)
        throw new OfflineError('STATUS_PREPARATION_REQUIRED');
      const activeTimerRuns = await this.statusTimerRuns(snapshot);
      if (
        JSON.stringify(activeTimerRuns) !==
        JSON.stringify(
          [...expectedActiveTimerRuns].sort((a, b) => a.laborId - b.laborId)
        )
      )
        throw new OfflineError('SERVER_CHANGED');
      const existing = await this.find(
        DRAFTS,
        statusDraftId(op.request.workOrderId)
      );
      const old = existing ? json<StatusDraft>(existing) : null;
      if ((old?.revision ?? null) !== expectedDraftRevision)
        throw new OfflineError('DRAFT_CHANGED');
      const clock = await this.nextDraftRevision();
      const draft: StatusDraft = {
        id: statusDraftId(op.request.workOrderId),
        kind: 'STATUS',
        workOrderId: op.request.workOrderId,
        status: old?.status || op.request.statusChange.status,
        feedback: old ? old.feedback : op.request.statusChange.feedback,
        signature: old ? old.signature : op.request.statusChange.signature,
        revision: clock.revision,
        baseRevision: expectedServerRevision,
        activeTimerRuns,
        updatedAt: this.now()
      };
      const fields = {
        work_order_id: String(draft.workOrderId),
        task_id: '',
        payload: JSON.stringify(draft),
        revision: draft.revision
      };
      await this.commit([
        this.clockChange(clock),
        existing
          ? this.change(existing, fields)
          : this.create(DRAFTS, draft.id, fields),
        this.change(row, { status: 'ABANDONED', updated_at: this.now() })
      ]);
      return draft;
    });
  }

  async getStatusReceiptsToRefresh(): Promise<LocalOperation[]> {
    return (
      await this.collection(OPERATIONS)
        .query(Q.where('status', 'APPLIED'))
        .fetch()
    )
      .map((row) => this.operation(row))
      .filter((op) => isStatusOperation(op.request) && !op.snapshotConfirmed);
  }

  private async applyStatusReceipt(
    row: Model,
    operation: LocalOperation,
    receipt: OperationReceipt
  ) {
    if (!isStatusOperation(operation.request))
      throw new OfflineError('INVALID_RECEIPT');
    const result = receipt.statusResult;
    const hidden = receipt.visibility === 'WORK_ORDER_UNAVAILABLE';
    if (
      receipt.status === 'APPLIED' &&
      !hidden &&
      (!result ||
        !Number.isSafeInteger(result.revision) ||
        result.revision < 0 ||
        result.chainBaseRevision !==
          operation.request.statusChange.baseRevision ||
        result.status !== operation.request.statusChange.status)
    )
      throw new OfflineError('INVALID_RECEIPT');
    if (
      operation.receipt &&
      (operation.receipt.status !== receipt.status ||
        operation.receipt.receivedAt !== receipt.receivedAt ||
        (result &&
          operation.receipt.statusResult &&
          JSON.stringify(result) !==
            JSON.stringify(operation.receipt.statusResult)))
    )
      throw new OfflineError('INVALID_RECEIPT');
    const settled = {
      ...operation.receipt,
      ...receipt,
      statusResult: result || operation.receipt?.statusResult
    };
    const workOrder = await this.find(
      WORK_ORDERS,
      String(operation.request.workOrderId)
    );
    const snapshot = workOrder ? json<OfflineSnapshot>(workOrder) : null;
    const records = [
      this.change(row, {
        status: receipt.status,
        receipt: JSON.stringify(settled),
        updated_at: this.now(),
        snapshot_confirmed: !!(
          operation.snapshotConfirmed ||
          hidden ||
          (result &&
            snapshot &&
            (snapshot.timerStatusRevision || 0) >= result.revision)
        )
      })
    ];
    if (
      workOrder &&
      (hidden ||
        ['ACCESS_REVOKED', 'TARGET_NOT_FOUND'].includes(receipt.code || ''))
    )
      records.push(
        this.change(workOrder, {
          available: false,
          unavailable_reason: receipt.code || 'ACCESS_REVOKED',
          availability_revision:
            Number(raw(workOrder, 'availability_revision')) + 1
        })
      );
    // The receipt owns only this submission, never a newer signature or feedback draft.
    await this.commit(records);
    return settled;
  }

  private async lastTimerOperation(
    workOrderId: number
  ): Promise<LocalOperation | undefined> {
    const operations = (await this.timeRows(workOrderId))
      .map((row) => this.operation(row))
      .filter(
        (op) =>
          op.status !== 'ABANDONED' && op.request.type !== 'CREATE_MANUAL_TIME'
      );
    return operations[operations.length - 1];
  }

  private timeDraftFields(draft: TimerDraft | ManualTimeDraft) {
    return {
      work_order_id: String(draft.workOrderId),
      task_id: '',
      payload: JSON.stringify(draft),
      revision: draft.revision
    };
  }

  private validateTimeBounds(startedAt: string, endedAt?: string, allowFuture = false) {
    const start = Date.parse(startedAt),
      end = endedAt === undefined ? undefined : Date.parse(endedAt);
    if (
      !Number.isFinite(start) ||
      (end !== undefined &&
        (!Number.isFinite(end) || Math.floor((end - start) / 1000) <= 0))
    )
      throw new OfflineError('INVALID_TIME');
    if (!allowFuture && (
      start > this.now() + 120000 ||
      (end !== undefined && end > this.now() + 120000)
    ))
      throw new OfflineError('TIME_IN_FUTURE');
  }

  private async timerPredecessor(workOrderId: number, labor?: OfflineLabor) {
    const previous = await this.lastTimerOperation(workOrderId);
    if (!previous) return undefined;
    if (['CONFLICT', 'REJECTED'].includes(previous.status))
      throw new OfflineError('PREVIOUS_OPERATION');
    if (previous.status !== 'APPLIED') return previous;
    const result = previous.receipt?.timeResult;
    // A new gesture may use a newer canonical row, but a retained draft never rebases itself.
    if (
      result &&
      labor &&
      result.laborId === labor.id &&
      labor.version > result.laborVersion
    )
      return undefined;
    if (result && labor && result.laborId !== labor.id) return undefined;
    if (result && !labor && previous.snapshotConfirmed) return undefined;
    if (previous.receipt?.visibility === 'LABOR_DELETED') return undefined;
    return previous;
  }

  async startTimer(workOrderId: number): Promise<TimerDraft> {
    const startedAt = new Date(this.now()).toISOString();
    this.assertStorage();
    return this.database.write(async () => {
      const existing = await this.find(DRAFTS, timerDraftId(workOrderId));
      if (existing) throw new OfflineError('TIMER_ALREADY_RUNNING');
      const snapshot = json<OfflineSnapshot>(
        await this.usableWorkOrder(workOrderId, true)
      );
      if (!snapshot.timePermissions)
        throw new OfflineError('TIME_PREPARATION_REQUIRED');
      const labor = this.primaryLabor(snapshot);
      const previous = await this.timerPredecessor(workOrderId, labor);
      if (
        labor?.status === 'RUNNING' &&
        (!previous || previous.request.type !== 'STOP_TIMER')
      ) {
        const stoppedByStatus = (await this.statusOperations(workOrderId)).some(
          (op) =>
            op.status === 'APPLIED' &&
            op.receipt?.statusResult?.stoppedTimerRuns?.some(
              (run) =>
                run.laborId === labor.id && run.timerRunId === labor.timerRunId
            )
        );
        // The stop is proven, but its Labor version must be read before resuming.
        if (stoppedByStatus)
          throw new OfflineError('STATUS_PREPARATION_REQUIRED');
        throw new OfflineError('TIMER_ALREADY_RUNNING');
      }
      if (
        !(labor || previous?.receipt?.timeResult
          ? snapshot.timePermissions.resumeTimer
          : snapshot.timePermissions.createTimer)
      )
        throw new OfflineError('EDIT_FORBIDDEN');
      const statusPrevious = await this.statusPredecessor(
        workOrderId,
        snapshot.timerStatusRevision || 0
      );
      if (
        statusPrevious &&
        isStatusOperation(statusPrevious.request) &&
        statusPrevious.request.statusChange.status === 'COMPLETE' &&
        statusPrevious.status !== 'APPLIED'
      )
        throw new OfflineError('STATUS_WORK_PENDING');
      const clock = await this.nextDraftRevision();
      const periodId = this.options.uuid();
      const request: TimerStartOperation = {
        ...this.identity(),
        operationId: this.options.uuid(),
        workOrderId,
        type: 'START_TIMER',
        occurredAt: startedAt,
        ...(previous ? { predecessorOperationId: previous.id } : {}),
        time: {
          periodId,
          startedAt,
          timerStatusRevision:
            statusPrevious && isStatusOperation(statusPrevious.request)
              ? statusPrevious.request.statusChange.baseRevision
              : snapshot.timerStatusRevision,
          ...(statusPrevious
            ? { statusPredecessorOperationId: statusPrevious.id }
            : {}),
          ...(labor ? { laborId: labor.id, laborVersion: labor.version } : {})
        }
      };
      const draft: TimerDraft = {
        id: timerDraftId(workOrderId),
        kind: 'TIMER',
        periodId,
        workOrderId,
        revision: clock.revision,
        startedAt,
        startOperationId: request.operationId,
        updatedAt: this.now()
      };
      await this.commit([
        this.clockChange(clock),
        this.create(DRAFTS, draft.id, this.timeDraftFields(draft)),
        this.createOperation(request, draft.revision)
      ]);
      return draft;
    });
  }

  async stopTimer(
    workOrderId: number,
    expectedRevision?: number,
    expectedServerTimer?: ObservedServerTimer
  ): Promise<LocalOperation> {
    const endedAt = new Date(this.now()).toISOString();
    this.assertStorage();
    return this.database.write(async () => {
      const snapshot = json<OfflineSnapshot>(
        await this.usableWorkOrder(workOrderId)
      );
      const row = await this.find(DRAFTS, timerDraftId(workOrderId));
      const draft = row ? json<TimerDraft>(row) : null;
      if (
        draft &&
        expectedRevision !== undefined &&
        draft.revision !== expectedRevision
      )
        throw new OfflineError('DRAFT_CHANGED');
      if (draft?.endedAt) throw new OfflineError('TIME_REVIEW_REQUIRED');
      const labor = this.primaryLabor(snapshot);
      if (
        expectedServerTimer &&
        (draft ||
          !labor ||
          labor.id !== expectedServerTimer.laborId ||
          labor.version !== expectedServerTimer.laborVersion ||
          labor.timerRunId !== expectedServerTimer.timerRunId ||
          labor.startedAt !== expectedServerTimer.startedAt ||
          labor.status !== 'RUNNING')
      )
        throw new OfflineError('TIMER_CHANGED');
      if (!draft && !expectedServerTimer)
        throw new OfflineError('TIMER_CHANGED');
      let start: TimerStartOperation | undefined;
      if (draft?.startOperationId) {
        const operation = await this.getOperation(draft.startOperationId);
        if (!operation || operation.request.type !== 'START_TIMER')
          throw new OfflineError('OPERATION_MISSING');
        start = operation.request;
      }
      if (!draft && labor?.status === 'RUNNING') {
        const previousStop = (await this.timeRows(workOrderId))
          .map((item) => this.operation(item))
          .find(
            (op) =>
              op.status !== 'ABANDONED' &&
              op.request.type === 'STOP_TIMER' &&
              (op.request.time.timerRunId === labor.timerRunId ||
                op.receipt?.timeResult?.timerRunId === labor.timerRunId)
          );
        if (previousStop) return previousStop;
      }
      if (!draft && (!labor || labor.status !== 'RUNNING' || !labor.timerRunId))
        throw new OfflineError('TIMER_NOT_RUNNING');
      if (!draft && !snapshot.timePermissions?.stopTimer)
        throw new OfflineError('EDIT_FORBIDDEN');
      const clock = await this.nextDraftRevision();
      const time: TimePayload = start
        ? {
            periodId: draft!.periodId,
            startedAt: draft!.startedAt,
            endedAt,
            startOperation: start
          }
        : {
            periodId: draft?.periodId || this.options.uuid(),
            startedAt: draft?.startedAt || labor!.startedAt,
            endedAt,
            laborId: draft?.laborId || labor!.id,
            laborVersion: draft?.laborVersion ?? labor!.version,
            timerRunId: draft?.timerRunId || labor!.timerRunId!,
            timerStatusRevision: snapshot.timerStatusRevision
          };
      try {
        this.validateTimeBounds(time.startedAt, time.endedAt);
      } catch (error) {
        // The stop gesture is durable even when its clock needs explicit review.
        const stopped: TimerDraft = {
          ...(draft || {
            id: timerDraftId(workOrderId),
            kind: 'TIMER' as const,
            workOrderId,
            periodId: time.periodId,
            startedAt: time.startedAt,
            laborId: time.laborId,
            laborVersion: time.laborVersion,
            timerRunId: time.timerRunId
          }),
          revision: clock.revision,
          endedAt,
          updatedAt: this.now()
        };
        await this.commit([
          this.clockChange(clock),
          row
            ? this.change(row, this.timeDraftFields(stopped))
            : this.create(DRAFTS, stopped.id, this.timeDraftFields(stopped))
        ]);
        throw error;
      }
      const request: TimeOperation = {
        ...this.identity(),
        operationId: this.options.uuid(),
        workOrderId,
        type: 'STOP_TIMER',
        occurredAt: endedAt,
        ...(start ? { predecessorOperationId: start.operationId } : {}),
        time
      };
      const operation = this.createOperation(request, clock.revision);
      await this.commit([
        this.clockChange(clock),
        operation,
        ...(row ? [row.prepareDestroyPermanently()] : [])
      ]);
      return this.operation(operation);
    });
  }

  async commitManualTime(
    workOrderId: number,
    input: ManualTimeInput,
    expectedRevision: number | null
  ): Promise<LocalOperation> {
    this.assertStorage();
    return this.database.write(async () => {
      const snapshot = json<OfflineSnapshot>(
        await this.usableWorkOrder(workOrderId, true)
      );
      if (!snapshot.timePermissions?.createManualTime)
        throw new OfflineError('EDIT_FORBIDDEN');
      const row = await this.find(DRAFTS, manualTimeDraftId(workOrderId));
      if ((row ? Number(raw(row, 'revision')) : null) !== expectedRevision)
        throw new OfflineError('DRAFT_CHANGED');
      const clock = await this.nextDraftRevision();
      const draft = {
        ...input,
        periodId: row
          ? json<ManualTimeDraft>(row).periodId
          : this.options.uuid()
      };
      const hours = Number(draft.hours),
        minutes = Number(draft.minutes);
      const duration = hours * 3600 + minutes * 60;
      if (
        !draft.hours.trim() ||
        !draft.minutes.trim() ||
        !Number.isFinite(hours) ||
        !Number.isFinite(minutes) ||
        hours < 0 ||
        minutes < 0 ||
        !Number.isSafeInteger(duration) ||
        duration <= 0 ||
        !Number.isFinite(Date.parse(draft.startedAt))
      )
        throw new OfflineError('INVALID_TIME');
      const end = Date.parse(draft.startedAt) + duration * 1000;
      if (!Number.isFinite(end) || Math.abs(end) > 8640000000000000)
        throw new OfflineError('INVALID_TIME');
      const endedAt = new Date(end).toISOString();
      this.validateTimeBounds(draft.startedAt, endedAt, true);
      const request: TimeOperation = {
        ...this.identity(),
        operationId: this.options.uuid(),
        workOrderId,
        type: 'CREATE_MANUAL_TIME',
        occurredAt: new Date(this.now()).toISOString(),
        time: {
          periodId: draft.periodId,
          startedAt: draft.startedAt,
          endedAt,
          ...(draft.includeToTotalTime === false
            ? { includeToTotalTime: false }
            : {})
        }
      };
      const operation = this.createOperation(request, clock.revision);
      await this.commit([
        operation,
        this.clockChange(clock),
        ...(row ? [row.prepareDestroyPermanently()] : [])
      ]);
      return this.operation(operation);
    });
  }

  abandonManualTimeDraft(workOrderId: number, revision: number) {
    return this.abandonDraftRow(manualTimeDraftId(workOrderId), revision);
  }

  private canAbandonKnownOperation(operation: LocalOperation) {
    return (
      (operation.status === 'QUEUED' && operation.attemptCount === 0) ||
      ['REJECTED', 'CONFLICT'].includes(operation.status)
    );
  }

  private async canAbandonTimeOperation(
    operation: LocalOperation
  ): Promise<boolean> {
    if (!this.canAbandonKnownOperation(operation)) return false;
    const request = operation.request;
    if (
      request.type === 'START_TIMER' &&
      (await this.timeRows(request.workOrderId)).some((row) => {
        const dependent = this.operation(row);
        return (
          dependent.status !== 'ABANDONED' &&
          dependent.request.type === 'STOP_TIMER' &&
          dependent.request.time.startOperation?.operationId === operation.id
        );
      })
    )
      return false;
    if (request.type !== 'STOP_TIMER' || !request.time.startOperation)
      return true;
    const start = await this.getOperation(
      request.time.startOperation.operationId
    );
    return (
      !!start &&
      (start.status === 'APPLIED' || this.canAbandonKnownOperation(start))
    );
  }

  private async abandonTimeOperationRows(
    row: Model,
    operation: LocalOperation
  ) {
    if (!(await this.canAbandonTimeOperation(operation)))
      throw new OfflineError('RESULT_UNKNOWN');
    const request = operation.request;
    if (!isTimeOperation(request)) throw new OfflineError('INVALID_OPERATION');
    const records = [
      this.change(row, { status: 'ABANDONED', updated_at: this.now() })
    ];
    const startId =
      request.type === 'STOP_TIMER'
        ? request.time.startOperation?.operationId
        : undefined;
    if (startId) {
      const startRow = await this.find(OPERATIONS, startId);
      if (startRow && this.canAbandonKnownOperation(this.operation(startRow)))
        records.push(
          this.change(startRow, { status: 'ABANDONED', updated_at: this.now() })
        );
    }
    const draftRow = await this.find(DRAFTS, timerDraftId(request.workOrderId));
    if (
      draftRow &&
      json<TimerDraft>(draftRow).startOperationId === operation.id
    )
      records.push(draftRow.prepareDestroyPermanently());
    await this.commit(records);
  }

  async abandonTimeDraft(workOrderId: number, revision: number): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(DRAFTS, timerDraftId(workOrderId));
      if (!row || Number(raw(row, 'revision')) !== revision)
        throw new OfflineError('DRAFT_CHANGED');
      const draft = json<TimerDraft>(row),
        records: Model[] = [];
      if (draft.startOperationId) {
        const startRow = await this.find(OPERATIONS, draft.startOperationId);
        if (!startRow) throw new OfflineError('OPERATION_MISSING');
        const start = this.operation(startRow);
        if (!(draft.reviewOperationId && start.status === 'APPLIED')) {
          if (!this.canAbandonKnownOperation(start))
            throw new OfflineError(
              start.status === 'APPLIED'
                ? 'TIMER_SERVER_RUNNING'
                : 'RESULT_UNKNOWN'
            );
          records.push(
            this.change(startRow, {
              status: 'ABANDONED',
              updated_at: this.now()
            })
          );
        }
      } else if (draft.timerRunId && !draft.reviewOperationId) {
        throw new OfflineError('TIMER_SERVER_RUNNING');
      }
      await this.commit([...records, row.prepareDestroyPermanently()]);
    });
  }

  private async canReviewBlockedTime(
    operation: LocalOperation
  ): Promise<boolean> {
    const request = operation.request;
    if (
      !isTimeOperation(request) ||
      operation.status !== 'QUEUED' ||
      operation.attemptCount !== 0
    )
      return false;
    const predecessorId =
      request.type === 'STOP_TIMER' && request.time.startOperation
        ? request.time.startOperation.predecessorOperationId
        : request.predecessorOperationId;
    const statusId =
      request.time.statusPredecessorOperationId ||
      request.time.startOperation?.time.statusPredecessorOperationId;
    const predecessors = await Promise.all(
      [predecessorId, statusId]
        .filter(Boolean)
        .map((id) => this.getOperation(id!))
    );
    // Missing/uncertain still prevents replacing an identity; a refused own status
    // can be reviewed using the same stopped-period review as a refused time.
    if (
      !predecessors.length ||
      predecessors.some(
        (previous) => !previous || ACTIVE.includes(previous.status)
      ) ||
      !predecessors.some(
        (previous) =>
          previous &&
          ['CONFLICT', 'REJECTED', 'ABANDONED'].includes(previous.status)
      )
    )
      return false;
    if (request.type === 'STOP_TIMER' && request.time.startOperation) {
      const startId = request.time.startOperation.operationId;
      const start = await this.getOperation(startId);
      if (!start || !this.canAbandonKnownOperation(start)) return false;
      // Another attempted finalization could still apply this same START.
      if (
        (await this.timeRows(request.workOrderId)).some((row) => {
          const other = this.operation(row);
          return (
            other.id !== operation.id &&
            other.status !== 'ABANDONED' &&
            other.request.type === 'STOP_TIMER' &&
            other.request.time.startOperation?.operationId === startId &&
            !this.canAbandonKnownOperation(other)
          );
        })
      )
        return false;
    }
    return true;
  }

  /** Rebase only after explicit review of this exact server row. Never sends work. */
  async reviewTimeOperation(
    operationId: string,
    expectedLaborVersion: number | null,
    preserveStatus = false,
    expectedTimerStatusRevision?: number
  ): Promise<TimerDraft | ManualTimeDraft> {
    this.assertStorage();
    return this.database.write(async () => {
      const row = await this.find(OPERATIONS, operationId);
      if (!row) throw new OfflineError('OPERATION_MISSING');
      const operation = this.operation(row),
        request = operation.request;
      if (!isTimeOperation(request))
        throw new OfflineError('INVALID_OPERATION');
      const blockedUnattempted = await this.canReviewBlockedTime(operation);
      if (
        !['CONFLICT', 'REJECTED'].includes(operation.status) &&
        !blockedUnattempted
      )
        throw new OfflineError('RESULT_UNKNOWN');
      const snapshot = json<OfflineSnapshot>(
        await this.usableWorkOrder(request.workOrderId, true)
      );
      if (
        expectedTimerStatusRevision !== undefined &&
        snapshot.timerStatusRevision !== expectedTimerStatusRevision
      )
        throw new OfflineError('SERVER_CHANGED');
      const labor = this.primaryLabor(snapshot);
      if (
        request.type !== 'CREATE_MANUAL_TIME' &&
        (labor?.version ?? null) !== expectedLaborVersion
      )
        throw new OfflineError('SERVER_CHANGED');
      const id =
        request.type === 'CREATE_MANUAL_TIME'
          ? manualTimeDraftId(request.workOrderId)
          : timerDraftId(request.workOrderId);
      if (await this.find(DRAFTS, id)) throw new OfflineError('DRAFT_CHANGED');
      const clock = await this.nextDraftRevision();
      const records: Model[] = [];
      let draft: TimerDraft | ManualTimeDraft;
      if (request.type === 'CREATE_MANUAL_TIME') {
        const seconds = Math.floor(
          (Date.parse(request.time.endedAt!) -
            Date.parse(request.time.startedAt)) /
            1000
        );
        draft = {
          id,
          kind: 'MANUAL_TIME',
          workOrderId: request.workOrderId,
          periodId: request.time.periodId,
          revision: clock.revision,
          startedAt: request.time.startedAt,
          hours: String(Math.floor(seconds / 3600)),
          minutes: String((seconds % 3600) / 60),
          includeToTotalTime: request.time.includeToTotalTime ?? true,
          updatedAt: this.now()
        };
      } else {
        let boundStart: LocalOperation | null = null;
        const startId =
          request.type === 'STOP_TIMER'
            ? request.time.startOperation?.operationId
            : undefined;
        if (startId) {
          boundStart = await this.getOperation(startId);
          if (
            !boundStart ||
            (!['APPLIED', 'REJECTED', 'CONFLICT'].includes(boundStart.status) &&
              !(
                blockedUnattempted &&
                boundStart.status === 'QUEUED' &&
                boundStart.attemptCount === 0
              ))
          )
            throw new OfflineError('RESULT_UNKNOWN');
        }
        if (
          boundStart?.status === 'APPLIED' &&
          boundStart.receipt?.timeResult?.closedWithoutActivation
        )
          throw new OfflineError('TIMER_CHANGED');
        const accepted = boundStart?.status === 'APPLIED';
        const binding = accepted
          ? boundStart!.receipt!.timeResult
          : request.time.timerRunId
          ? request.time
          : undefined;
        if (
          binding &&
          (!labor ||
            labor.id !== binding.laborId ||
            labor.timerRunId !== binding.timerRunId ||
            labor.status !== 'RUNNING')
        )
          throw new OfflineError('TIMER_CHANGED');
        if (!binding && labor?.status === 'RUNNING')
          throw new OfflineError('TIMER_ALREADY_RUNNING');
        draft = {
          id,
          kind: 'TIMER',
          workOrderId: request.workOrderId,
          periodId: request.time.periodId,
          revision: clock.revision,
          startedAt: request.time.startedAt,
          endedAt: request.time.endedAt,
          ...(accepted ? { startOperationId: startId } : {}),
          ...(labor
            ? {
                laborId: labor.id,
                laborVersion: labor.version,
                ...(binding ? { timerRunId: labor.timerRunId! } : {})
              }
            : {}),
          reviewOperationId: operation.id,
          timerStatusRevision: snapshot.timerStatusRevision,
          preserveStatus,
          updatedAt: this.now()
        };
        if (
          boundStart &&
          !accepted &&
          this.canAbandonKnownOperation(boundStart)
        ) {
          const startRow = await this.find(OPERATIONS, boundStart.id);
          records.push(
            this.change(startRow!, {
              status: 'ABANDONED',
              updated_at: this.now()
            })
          );
        }
      }
      records.push(
        this.clockChange(clock),
        this.create(DRAFTS, id, this.timeDraftFields(draft)),
        this.change(row, { status: 'ABANDONED', updated_at: this.now() })
      );
      await this.commit(records);
      return draft;
    });
  }

  async saveTimerReview(
    workOrderId: number,
    input: { startedAt: string; endedAt: string },
    revision: number
  ): Promise<TimerDraft> {
    this.assertStorage();
    return this.database.write(async () => {
      await this.usableWorkOrder(workOrderId, true);
      const row = await this.find(DRAFTS, timerDraftId(workOrderId));
      if (!row || Number(raw(row, 'revision')) !== revision)
        throw new OfflineError('DRAFT_CHANGED');
      const draft = json<TimerDraft>(row);
      if (!draft.endedAt) throw new OfflineError('TIMER_ALREADY_RUNNING');
      let basis = draft;
      const records: Model[] = [];
      if (
        input.startedAt !== draft.startedAt &&
        (draft.startOperationId || draft.timerRunId)
      ) {
        if (draft.timerRunId || !draft.startOperationId)
          throw new OfflineError('TIMER_CHANGED');
        const startRow = await this.find(OPERATIONS, draft.startOperationId);
        const start = startRow ? this.operation(startRow) : null;
        if (
          !start ||
          start.request.type !== 'START_TIMER' ||
          !this.canAbandonKnownOperation(start) ||
          (await this.timeRows(workOrderId)).some((row) => {
            const stop = this.operation(row);
            return (
              stop.status !== 'ABANDONED' &&
              stop.request.type === 'STOP_TIMER' &&
              stop.request.time.startOperation?.operationId === start.id
            );
          })
        )
          throw new OfflineError('RESULT_UNKNOWN');
        // Explicit clock correction replaces an unapplied identity, never edits a submitted request.
        basis = {
          ...draft,
          startOperationId: undefined,
          laborId: start.request.time.laborId,
          laborVersion: start.request.time.laborVersion,
          timerStatusRevision: start.request.time.timerStatusRevision,
          predecessorOperationId: start.request.predecessorOperationId,
          statusPredecessorOperationId: start.request.time.statusPredecessorOperationId
        };
        records.push(
          this.change(startRow!, {
            status: 'ABANDONED',
            updated_at: this.now()
          })
        );
      }
      const clock = await this.nextDraftRevision();
      const updated = {
        ...basis,
        ...input,
        revision: clock.revision,
        updatedAt: this.now()
      };
      await this.commit([
        ...records,
        this.clockChange(clock),
        this.change(row, this.timeDraftFields(updated))
      ]);
      return updated;
    });
  }

  async submitReviewedTimer(
    workOrderId: number,
    revision: number
  ): Promise<LocalOperation> {
    this.assertStorage();
    return this.database.write(async () => {
      const snapshot = json<OfflineSnapshot>(
        await this.usableWorkOrder(workOrderId, true)
      );
      const row = await this.find(DRAFTS, timerDraftId(workOrderId));
      if (!row || Number(raw(row, 'revision')) !== revision)
        throw new OfflineError('DRAFT_CHANGED');
      const draft = json<TimerDraft>(row);
      this.validateTimeBounds(draft.startedAt, draft.endedAt);
      if (!draft.endedAt) throw new OfflineError('TIME_REVIEW_REQUIRED');
      const labor = this.primaryLabor(snapshot);
      if (
        draft.reviewOperationId &&
        ((labor?.id ?? null) !== (draft.laborId ?? null) ||
          (labor?.version ?? null) !== (draft.laborVersion ?? null))
      )
        throw new OfflineError('SERVER_CHANGED');
      const records: Model[] = [];
      let start: TimerStartOperation | undefined;
      if (draft.startOperationId) {
        const original = await this.getOperation(draft.startOperationId);
        if (!original || original.request.type !== 'START_TIMER')
          throw new OfflineError('OPERATION_MISSING');
        start = original.request;
      } else if (!draft.timerRunId) {
        start = {
          ...this.identity(),
          operationId: this.options.uuid(),
          type: 'START_TIMER',
          workOrderId,
          occurredAt: draft.startedAt,
          ...(draft.predecessorOperationId
            ? { predecessorOperationId: draft.predecessorOperationId }
            : {}),
          time: {
            periodId: draft.periodId,
            startedAt: draft.startedAt,
            timerStatusRevision: draft.timerStatusRevision,
            ...(draft.statusPredecessorOperationId
              ? { statusPredecessorOperationId: draft.statusPredecessorOperationId }
              : {}),
            ...(draft.laborId == null
              ? {}
              : { laborId: draft.laborId, laborVersion: draft.laborVersion })
          }
        };
        records.push(this.createOperation(start, revision));
      }
      const request: TimeOperation = {
        ...this.identity(),
        operationId: this.options.uuid(),
        type: 'STOP_TIMER',
        workOrderId,
        occurredAt: new Date(this.now()).toISOString(),
        ...(start ? { predecessorOperationId: start.operationId } : {}),
        time: {
          periodId: draft.periodId,
          startedAt: draft.startedAt,
          endedAt: draft.endedAt,
          ...(start ? { startOperation: start } : {}),
          ...(draft.laborId == null
            ? {}
            : { laborId: draft.laborId, laborVersion: draft.laborVersion }),
          ...(draft.timerRunId ? { timerRunId: draft.timerRunId } : {}),
          ...(draft.preserveStatus ? { preserveStatus: true } : {}),
          timerStatusRevision: draft.timerStatusRevision
        }
      };
      const operation = this.createOperation(request, revision);
      await this.commit([
        ...records,
        operation,
        row.prepareDestroyPermanently()
      ]);
      return this.operation(operation);
    });
  }

  async getTimeView(workOrderId: number): Promise<OfflineTimeView> {
    this.assertStorage();
    return this.database.read(() => this.readTimeView(workOrderId));
  }

  private async readTimeView(workOrderId: number): Promise<OfflineTimeView> {
    const row = await this.find(WORK_ORDERS, String(workOrderId));
    const available = !!row && !!raw(row, 'available');
    if (!available)
      return {
        available: false,
        labors: [],
        permissions: NO_TIME_PERMISSIONS,
        timerStatusRevision: 0,
        activePeriod: null,
        serverTimer: null,
        manualDraft: null,
        operations: []
      };
    const snapshot = json<OfflineSnapshot>(row!);
    const active = await this.find(DRAFTS, timerDraftId(workOrderId));
    const manual = await this.find(DRAFTS, manualTimeDraftId(workOrderId));
    const operations = (await this.timeRows(workOrderId))
      .map((item) => this.operation(item))
      .filter((op) => op.status !== 'ABANDONED');
    for (const operation of operations) {
      operation.blockedReason = await this.blockedReason(operation);
      operation.canReviewTime =
        ['CONFLICT', 'REJECTED'].includes(operation.status) ||
        (await this.canReviewBlockedTime(operation));
    }
    const primary = this.primaryLabor(snapshot);
    const statusStops = (await this.statusOperations(workOrderId))
      .filter((op) => op.status === 'APPLIED')
      .flatMap((op) => op.receipt?.statusResult?.stoppedTimerRuns || []);
    const stopped =
      primary &&
      (statusStops.some(
        (run) =>
          run.laborId === primary.id && run.timerRunId === primary.timerRunId
      ) ||
        operations.some((op) => {
          const request = op.request;
          if (request.type !== 'STOP_TIMER') return false;
          const start = request.time.startOperation
            ? operations.find(
                (item) => item.id === request.time.startOperation!.operationId
              )
            : undefined;
          return (
            request.time.timerRunId === primary.timerRunId ||
            op.receipt?.timeResult?.timerRunId === primary.timerRunId ||
            start?.receipt?.timeResult?.timerRunId === primary.timerRunId ||
            // Do not relight a stopped local clock while its submitted start is still unconfirmed.
            (!!start && ['QUEUED', 'SENDING', 'UNKNOWN'].includes(start.status))
          );
        }));
    return {
      available,
      labors: snapshot.labors || [],
      permissions: snapshot.timePermissions || NO_TIME_PERMISSIONS,
      timerStatusRevision: snapshot.timerStatusRevision || 0,
      activePeriod: active ? json<TimerDraft>(active) : null,
      serverTimer: primary?.status === 'RUNNING' && !stopped ? primary : null,
      manualDraft: manual ? json<ManualTimeDraft>(manual) : null,
      operations
    };
  }

  observeTime(workOrderId: number) {
    return this.changes().pipe(switchMap(() => this.getTimeView(workOrderId)));
  }

  async isTimerStartClosed(operationId: string): Promise<boolean> {
    const row = await this.find(OPERATIONS, operationId);
    if (!row) return false;
    const request = this.operation(row).request;
    if (request.type !== 'START_TIMER') return false;
    const draft = await this.find(DRAFTS, timerDraftId(request.workOrderId));
    if (
      draft &&
      json<TimerDraft>(draft).startOperationId === operationId &&
      json<TimerDraft>(draft).endedAt
    )
      return true;
    return (await this.timeRows(request.workOrderId)).some((other) => {
      const op = this.operation(other);
      return (
        op.status !== 'ABANDONED' &&
        op.request.type === 'STOP_TIMER' &&
        op.request.time.startOperation?.operationId === operationId
      );
    });
  }

  async canSendTimeOperation(operation: LocalOperation): Promise<boolean> {
    if (!isTimeOperation(operation.request)) return true;
    const request = operation.request;
    const statusPredecessor =
      request.time.statusPredecessorOperationId ||
      request.time.startOperation?.time.statusPredecessorOperationId;
    if (
      operation.attemptCount === 0 &&
      statusPredecessor &&
      (await this.getOperation(statusPredecessor))?.status !== 'APPLIED'
    )
      return false;
    if (
      request.type === 'START_TIMER' &&
      (await this.isTimerStartClosed(operation.id))
    )
      return false;
    const predecessorId =
      request.type === 'STOP_TIMER' && request.time.startOperation
        ? request.time.startOperation.predecessorOperationId
        : request.predecessorOperationId;
    if (predecessorId) {
      const previous = await this.getOperation(predecessorId);
      if (previous?.status !== 'APPLIED') return false;
    }
    // Once attempted, the immutable operation needs a terminal answer even after rights change.
    if (operation.attemptCount > 0 || request.type === 'STOP_TIMER')
      return true;
    const view = await this.readTimeView(request.workOrderId);
    if (!view.available) return false;
    if (request.type === 'CREATE_MANUAL_TIME')
      return view.permissions.createManualTime;
    return request.time.laborId || request.predecessorOperationId
      ? view.permissions.resumeTimer
      : view.permissions.createTimer;
  }

  async getTimeReceiptsToRefresh(): Promise<LocalOperation[]> {
    this.assertStorage();
    return (
      await this.collection(OPERATIONS)
        .query(Q.where('status', 'APPLIED'), Q.where('task_id', ''))
        .fetch()
    )
      .map((row) => this.operation(row))
      .filter(
        (op) =>
          isTimeOperation(op.request) &&
          (!op.snapshotConfirmed || !op.receipt?.timeResult) &&
          op.receipt?.visibility !== 'LABOR_DELETED'
      );
  }

  /** The field gesture is the commit. A submitted request stays immutable once attempted. */
  async commitTaskField(
    workOrderId: number,
    taskId: number,
    field: TaskField,
    value: string,
    seenVersion: number
  ) {
    this.assertStorage();
    await this.database.write(async () => {
      const { server } = await this.usableTask(
        workOrderId,
        taskId,
        true,
        field
      );
      this.validateTaskInput(server, value, field);
      const rows = await this.unresolvedRows(taskId);
      const previousRow = rows[rows.length - 1];
      const previous = previousRow && this.operation(previousRow);
      if (rows.some((row) => !ACTIVE.includes(this.operation(row).status)))
        throw new OfflineError('PREVIOUS_OPERATION');
      // Only unsent commands may be edited. A closure which already references
      // an operation must continue to see the value it was submitted with.
      const sameField = [...rows]
        .reverse()
        .find((row) => operationField(this.operation(row).request) === field);
      if (sameField) {
        const queued = this.operation(sameField);
        const closures = await this.statusOperations(workOrderId);
        const captured = closures.some(
          (op) =>
            isStatusOperation(op.request) &&
            op.request.statusChange.dependencyOperationIds.includes(
              queued.id
            ) &&
            ACTIVE.includes(op.status)
        );
        if (queued.status === 'QUEUED' && !queued.attemptCount && !captured) {
          await this.commit([
            this.change(sameField, {
              request: JSON.stringify({ ...queued.request, [field]: value }),
              updated_at: this.now()
            })
          ]);
          return;
        }
      }
      let baseVersion = seenVersion;
      if (previous && isTaskOperation(previous.request))
        baseVersion = previous.request.baseVersion;
      else if (server.version !== seenVersion) {
        // A confirmation from this phone can arrive between rendering and tapping.
        const accepted = await this.collection(OPERATIONS)
          .query(
            Q.where('task_id', String(taskId)),
            Q.where('status', 'APPLIED')
          )
          .fetch();
        if (
          accepted.some((row) => {
            const { receipt, request } = this.operation(row);
            return (
              isTaskOperation(request) &&
              request.baseVersion === seenVersion &&
              receipt?.task?.version === server.version
            );
          })
        )
          baseVersion = server.version;
      }
      const clock = await this.nextDraftRevision();
      const common = {
        ...this.identity(),
        workOrderId,
        taskId,
        baseVersion,
        operationId: this.options.uuid(),
        occurredAt: new Date(this.now()).toISOString(),
        ...(previous ? { predecessorOperationId: previous.id } : {})
      };
      const request: OperationRequest =
        field === 'notes'
          ? { ...common, type: 'SET_TASK_NOTES', notes: value }
          : { ...common, type: 'SET_TASK_VALUE', value };
      const records = [this.createOperation(request, clock.revision)];
      await this.commit([...records, this.clockChange(clock)]);
    });
  }

  async publishComment(
    workOrderId: number,
    content: string,
    fileIds: string[],
    reviewRevision: number | null
  ) {
    this.assertStorage();
    return this.database.write(async () => {
      const target = json<OfflineSnapshot>(
        await this.usableWorkOrder(workOrderId)
      );
      if (!(target.canComment ?? target.canEdit))
        throw new OfflineError('EDIT_FORBIDDEN');
      if (!content.trim()) throw new OfflineError('COMMENT_EMPTY');
      const row = await this.find(DRAFTS, commentDraftId(workOrderId));
      if ((row ? Number(raw(row, 'revision')) : null) !== reviewRevision)
        throw new OfflineError('DRAFT_CHANGED');
      const reviewed = row ? json<CommentDraft>(row).fileIds ?? [] : [];
      const clock = await this.nextDraftRevision();
      const transfers = await this.prepareTransfers(
        workOrderId,
        { kind: 'COMMENT' },
        [...reviewed, ...fileIds],
        clock.revision
      );
      const operation = this.createOperation(
        {
          ...this.identity(),
          operationId: this.options.uuid(),
          type: 'CREATE_COMMENT',
          workOrderId,
          content,
          ...(transfers.ids.length ? { fileTransferIds: transfers.ids } : {}),
          occurredAt: new Date(this.now()).toISOString()
        },
        clock.revision
      );
      await this.commit([
        ...transfers.records(),
        operation,
        this.clockChange(clock),
        ...(row ? [row.prepareDestroyPermanently()] : [])
      ]);
    });
  }

  async changeComment(
    workOrderId: number,
    commentId: number,
    baseCommentUpdatedAt: string,
    content?: string
  ): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const snapshot = json<OfflineSnapshot>(
        await this.usableWorkOrder(workOrderId)
      );
      const owner = this.identity().userId;
      const comment = snapshot.comments.find((item) => item.id === commentId);
      if (!comment || comment.system || comment.user?.id !== owner)
        throw new OfflineError('EDIT_FORBIDDEN');
      if (comment.updatedAt !== baseCommentUpdatedAt)
        throw new OfflineError('SERVER_CHANGED');
      if (content !== undefined && !content.trim())
        throw new OfflineError('COMMENT_EMPTY');
      const previous = await this.collection(OPERATIONS)
        .query(Q.where('work_order_id', String(workOrderId)))
        .fetch();
      if (previous.some((row) => {
        const operation = this.operation(row);
        return (
          (operation.request.type === 'UPDATE_COMMENT' ||
            operation.request.type === 'DELETE_COMMENT') &&
          operation.request.commentId === commentId &&
          (UNRESOLVED.includes(operation.status) ||
            (operation.status === 'APPLIED' && !operation.snapshotConfirmed))
        );
      })) throw new OfflineError('PREVIOUS_OPERATION');
      const clock = await this.nextDraftRevision();
      const request: OperationRequest = {
        ...this.identity(),
        operationId: this.options.uuid(),
        workOrderId,
        occurredAt: new Date(this.now()).toISOString(),
        commentId,
        baseCommentUpdatedAt,
        ...(content === undefined
          ? { type: 'DELETE_COMMENT' as const }
          : { type: 'UPDATE_COMMENT' as const, content })
      };
      await this.commit([
        this.createOperation(request, clock.revision),
        this.clockChange(clock)
      ]);
    });
  }

  async editQueuedComment(operationId: string, content: string): Promise<void> {
    this.assertStorage();
    if (!content.trim()) throw new OfflineError('COMMENT_EMPTY');
    await this.database.write(async () => {
      const row = await this.find(OPERATIONS, operationId);
      if (!row) throw new OfflineError('OPERATION_MISSING');
      const operation = this.operation(row);
      // A request that has never left this device has no server receipt to preserve.
      if (operation.request.type !== 'CREATE_COMMENT' ||
        operation.status !== 'QUEUED' || operation.attemptCount !== 0)
        throw new OfflineError('RESULT_UNKNOWN');
      const snapshot = json<OfflineSnapshot>(
        await this.usableWorkOrder(operation.request.workOrderId)
      );
      if (!(snapshot.canComment ?? snapshot.canEdit))
        throw new OfflineError('EDIT_FORBIDDEN');
      await this.commit([this.change(row, {
        request: JSON.stringify({ ...operation.request, content }),
        updated_at: this.now()
      })]);
    });
  }

  async resolveCommentMutation(
    operationId: string,
    serverUpdatedAt: string | null,
    keepLocal: boolean
  ): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(OPERATIONS, operationId);
      if (!row) throw new OfflineError('OPERATION_MISSING');
      const operation = this.operation(row);
      const request = operation.request;
      if ((request.type !== 'UPDATE_COMMENT' && request.type !== 'DELETE_COMMENT') ||
        operation.status !== 'CONFLICT') throw new OfflineError('RESULT_UNKNOWN');
      if (!keepLocal) {
        await this.commit([this.change(row, { status: 'ABANDONED', updated_at: this.now() })]);
        return;
      }
      const snapshot = json<OfflineSnapshot>(await this.usableWorkOrder(request.workOrderId));
      const comment = snapshot.comments.find((item) => item.id === request.commentId);
      if (!comment || !serverUpdatedAt || comment.updatedAt !== serverUpdatedAt ||
        comment.system || comment.user?.id !== this.identity().userId)
        throw new OfflineError('SERVER_CHANGED');
      const clock = await this.nextDraftRevision();
      await this.commit([
        this.change(row, { status: 'ABANDONED', updated_at: this.now() }),
        this.createOperation({
          ...request,
          operationId: this.options.uuid(),
          baseCommentUpdatedAt: serverUpdatedAt,
          occurredAt: new Date(this.now()).toISOString()
        }, clock.revision),
        this.clockChange(clock)
      ]);
    });
  }

  private async abandonDraftRow(id: string, revision: number) {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(DRAFTS, id);
      if (!row || Number(raw(row, 'revision')) !== revision)
        throw new OfflineError('DRAFT_CHANGED');
      await this.commit([row.prepareDestroyPermanently()]);
    });
  }
  abandonDraft(
    taskId: number,
    expectedRevision: number,
    field: TaskField = 'value'
  ): Promise<void> {
    return this.abandonDraftRow(draftId(taskId, field), expectedRevision);
  }
  abandonCommentDraft(
    workOrderId: number,
    expectedRevision: number
  ): Promise<void> {
    return this.abandonDraftRow(commentDraftId(workOrderId), expectedRevision);
  }

  async abandonDeletedCreationDraft(
    workOrderId: number,
    id: string,
    revision: number
  ) {
    this.assertStorage();
    const [copy, draft] = await this.database.read(() => Promise.all([
      this.find(WORK_ORDERS, String(workOrderId)),
      this.find(DRAFTS, id)
    ]));
    if (
      workOrderId >= 0 || !copy || raw(copy, 'available') ||
      raw(copy, 'unavailable_reason') !== 'TARGET_NOT_FOUND'
    )
      throw new OfflineError('TARGET_UNAVAILABLE');
    if (!draft || raw(draft, 'work_order_id') !== String(workOrderId))
      throw new OfflineError('DRAFT_CHANGED');
    if (id === timerDraftId(workOrderId))
      await this.abandonTimeDraft(workOrderId, revision);
    else await this.abandonDraftRow(id, revision);
  }

  private async blockedReason(
    operation: LocalOperation
  ): Promise<string | undefined> {
    const request = operation.request;
    if (isStatusOperation(request)) return this.statusBlockedReason(operation);
    for (const id of transferIds(request)) {
      const dependency = await this.getOperation(id);
      if (
        !dependency ||
        ['REJECTED', 'CONFLICT', 'ABANDONED'].includes(dependency.status) ||
        dependency.receipt?.visibility === 'FILE_DELETED' ||
        dependency.receipt?.visibility === 'TARGET_UNAVAILABLE'
      )
        return 'TRANSFER_FAILED';
      if (
        dependency.status === 'QUEUED' &&
        dependency.attemptCount === 0 &&
        (await this.getTransferFile(id))?.status === 'ERROR'
      )
        return 'TRANSFER_FAILED';
    }
    if (isTimeOperation(request)) {
      const statusId =
        request.time.statusPredecessorOperationId ||
        request.time.startOperation?.time.statusPredecessorOperationId;
      if (statusId) {
        const status = await this.getOperation(statusId);
        if (
          !status ||
          ['CONFLICT', 'REJECTED', 'ABANDONED'].includes(status.status)
        )
          return 'PREDECESSOR_FAILED';
      }
      const id =
        request.type === 'STOP_TIMER' && request.time.startOperation
          ? request.time.startOperation.predecessorOperationId
          : request.predecessorOperationId;
      if (!id) return undefined;
      const previous = await this.getOperation(id);
      return !previous ||
        ['CONFLICT', 'REJECTED', 'ABANDONED'].includes(previous.status)
        ? 'PREDECESSOR_FAILED'
        : undefined;
    }
    if (!isTaskOperation(request) || !request.predecessorOperationId)
      return undefined;
    const predecessor = await this.getOperation(request.predecessorOperationId);
    if (
      !predecessor ||
      ['CONFLICT', 'REJECTED', 'ABANDONED'].includes(predecessor.status)
    )
      return 'PREDECESSOR_FAILED';
    return undefined;
  }

  async abandonOperation(operationId: string): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(OPERATIONS, operationId);
      if (!row) {
        const draft = await this.find(DRAFTS, operationId);
        if (
          draft &&
          String(raw(draft, 'work_order_id')).startsWith(CREATION_PREFIX)
        )
          await this.commit([draft.prepareDestroyPermanently()]);
        return;
      }
      const operation = this.operation(row);
      if (
        !(
          (operation.status === 'QUEUED' && operation.attemptCount === 0) ||
          operation.status === 'REJECTED' ||
          operation.status === 'CONFLICT'
        )
      )
        throw new OfflineError('RESULT_UNKNOWN');
      if (isTimeOperation(operation.request)) {
        await this.abandonTimeOperationRows(row, operation);
        return;
      }
      const creationCopy =
        operation.request.type === 'CREATE_WORK_ORDER'
          ? await this.creationCopy(operationId)
          : null;
      if (creationCopy && (await this.hasUnresolved(Number(creationCopy.id))))
        throw new OfflineError('WORK_PENDING');
      const creationTasks = creationCopy
        ? await this.collection(TASKS)
            .query(Q.where('work_order_id', creationCopy.id))
            .fetch()
        : [];
      if (
        creationCopy &&
        (await this.collection(FILES).query().fetch()).some((row) => {
          const file = json<LocalFile>(row);
          return (
            file.importWorkOrderId === Number(creationCopy.id) &&
            file.status !== 'DELETING'
          );
        })
      )
        throw new OfflineError('WORK_PENDING');
      const drafts = !isTaskOperation(operation.request)
        ? []
        : await this.collection(DRAFTS)
            .query(Q.where('task_id', String(operation.request.taskId)))
            .fetch();
      const records = [
        this.change(row, { status: 'ABANDONED', updated_at: this.now() })
      ];
      if (creationCopy)
        records.push(
          creationCopy.prepareDestroyPermanently(),
          ...creationTasks.map((task) => task.prepareDestroyPermanently())
        );
      const otherParents = (await this.unresolvedRows())
        .map((item) => this.operation(item))
        .filter((item) => item.id !== operationId);
      for (const id of transferIds(operation.request)) {
        if (
          otherParents.some((parent) =>
            transferIds(parent.request).includes(id)
          )
        )
          continue;
        const dependencyRow = await this.find(OPERATIONS, id);
        if (!dependencyRow) continue;
        const dependency = this.operation(dependencyRow);
        if (
          (dependency.status === 'QUEUED' && dependency.attemptCount === 0) ||
          ['REJECTED', 'CONFLICT'].includes(dependency.status)
        )
          records.push(
            this.change(dependencyRow, {
              status: 'ABANDONED',
              updated_at: this.now()
            })
          );
      }

      for (const draftRow of drafts) {
        const draft = json<TaskDraft>(draftRow);
        if (draft.basedOnOperationId === operationId)
          records.push(
            this.change(draftRow, {
              payload: JSON.stringify({
                ...draft,
                blockedReason: 'PREDECESSOR_ABANDONED'
              })
            })
          );
      }
      await this.commit(records);
    });
  }

  async settleTaskField(
    workOrderId: number,
    taskId: number,
    field: TaskField,
    operationId: string,
    localValue: string,
    serverVersion: number,
    keepLocal: boolean
  ) {
    this.assertStorage();
    await this.database.write(async () => {
      const { server } = await this.usableTask(
        workOrderId,
        taskId,
        keepLocal,
        field
      );
      if (server.version !== serverVersion)
        throw new OfflineError('SERVER_CHANGED');
      const rows = (await this.unresolvedRows(taskId)).filter(
        (row) => operationField(this.operation(row).request) === field
      );
      const latest = rows.length && this.operation(rows[rows.length - 1]);
      if (
        !latest ||
        latest.id !== operationId ||
        operationText(latest.request) !== localValue
      )
        throw new OfflineError('DRAFT_CHANGED');
      if (
        rows.some((row) => !this.canAbandonKnownOperation(this.operation(row)))
      )
        throw new OfflineError('RESULT_UNKNOWN');
      const clock = await this.nextDraftRevision();
      if (keepLocal) this.validateTaskInput(server, localValue, field);
      const records = rows.map((row) =>
        this.change(row, { status: 'ABANDONED', updated_at: this.now() })
      );
      if (keepLocal) {
        const common = {
          ...this.identity(),
          workOrderId,
          taskId,
          baseVersion: serverVersion,
          operationId: this.options.uuid(),
          occurredAt: new Date(this.now()).toISOString()
        };
        records.push(
          this.createOperation(
            field === 'notes'
              ? { ...common, type: 'SET_TASK_NOTES', notes: localValue }
              : { ...common, type: 'SET_TASK_VALUE', value: localValue },
            clock.revision
          ),
          this.clockChange(clock)
        );
      }
      await this.commit(records);
    });
  }

  private async applyTimeReceipt(
    row: Model,
    operation: LocalOperation,
    receipt: OperationReceipt
  ) {
    if (!isTimeOperation(operation.request))
      throw new OfflineError('INVALID_RECEIPT');
    const entries: {
      row: Model;
      operation: LocalOperation;
      receipt: OperationReceipt;
    }[] = [];
    if (receipt.startReceipt) {
      const start =
        operation.request.type === 'STOP_TIMER'
          ? operation.request.time.startOperation
          : undefined;
      if (
        !start ||
        receipt.startReceipt.operationId !== start.operationId ||
        receipt.startReceipt.startReceipt
      )
        throw new OfflineError('INVALID_RECEIPT');
      const startRow = await this.find(OPERATIONS, start.operationId);
      if (!startRow) throw new OfflineError('INVALID_RECEIPT');
      const startOp = this.operation(startRow);
      if (
        startOp.request.type !== 'START_TIMER' ||
        startOp.request.time.periodId !== operation.request.time.periodId
      )
        throw new OfflineError('INVALID_RECEIPT');
      entries.push({
        row: startRow,
        operation: startOp,
        receipt: receipt.startReceipt
      });
    }
    entries.push({ row, operation, receipt });
    const workOrder = await this.find(
      WORK_ORDERS,
      String(operation.request.workOrderId)
    );
    const snapshot = workOrder ? json<OfflineSnapshot>(workOrder) : null;
    const updates: { row: Model; receipt: OperationReceipt; confirmed: boolean }[] = [];
    let draftToRemove: Model | null = null;
    let unavailable = false;
    for (const entry of entries) {
      const { operation: op } = entry;
      let result = entry.receipt;
      if (
        !isTimeOperation(op.request) ||
        !['APPLIED', 'CONFLICT', 'REJECTED'].includes(result.status) ||
        result.task ||
        result.commentId ||
        result.fileId
      )
        throw new OfflineError('INVALID_RECEIPT');
      if (op.status === 'ABANDONED') continue;
      const hidden =
        result.visibility === 'WORK_ORDER_UNAVAILABLE' ||
        result.code === 'ACCESS_REVOKED';
      if (result.status === 'APPLIED' && !hidden) {
        const time = result.timeResult;
        if (
          !time ||
          time.periodId !== op.request.time.periodId ||
          !Number.isSafeInteger(time.laborId) ||
          time.laborId <= 0 ||
          !Number.isSafeInteger(time.laborVersion) ||
          time.laborVersion < 0 ||
          !Number.isSafeInteger(time.durationAdded) ||
          time.durationAdded < 0
        )
          throw new OfflineError('INVALID_RECEIPT');
      }
      if (op.receipt) {
        if (
          op.receipt.status !== result.status ||
          op.receipt.receivedAt !== result.receivedAt ||
          (result.timeResult &&
            op.receipt.timeResult &&
            JSON.stringify(op.receipt.timeResult) !==
              JSON.stringify(result.timeResult))
        )
          throw new OfflineError('INVALID_RECEIPT');
        result = {
          ...op.receipt,
          ...(result.timeResult ? { timeResult: result.timeResult } : {}),
          ...(result.startReceipt ? { startReceipt: result.startReceipt } : {}),
          visibility: result.visibility || op.receipt.visibility
        };
      }
      const time = result.timeResult;
      const canonical = snapshot?.labors?.find(
        (labor) => labor.id === time?.laborId
      );
      const confirmed =
        (op.snapshotConfirmed && !!op.receipt?.timeResult) ||
        result.visibility === 'LABOR_DELETED' ||
        hidden ||
        !!(time && canonical && canonical.version >= time.laborVersion);
      updates.push({ row: entry.row, receipt: result, confirmed: !!confirmed });
      unavailable ||= hidden || result.code === 'TARGET_NOT_FOUND';
      if (op.request.type === 'STOP_TIMER' && result.status === 'APPLIED') {
        const draft = await this.find(
          DRAFTS,
          timerDraftId(op.request.workOrderId)
        );
        if (
          draft &&
          json<TimerDraft>(draft).periodId === op.request.time.periodId
        )
          draftToRemove = draft;
      }
    }
    // Preparing WatermelonDB records changes their in-memory state. Wait until
    // both receipts are validated before preparing either change.
    const records = updates.map((update) =>
      this.change(update.row, {
        status: update.receipt.status,
        receipt: JSON.stringify(update.receipt),
        updated_at: this.now(),
        snapshot_confirmed: update.confirmed
      })
    );
    if (draftToRemove) records.push(draftToRemove.prepareDestroyPermanently());
    if (unavailable && workOrder && raw(workOrder, 'available'))
      records.push(
        this.change(workOrder, {
          available: false,
          unavailable_reason: receipt.code || 'ACCESS_REVOKED',
          availability_revision:
            Number(raw(workOrder, 'availability_revision')) + 1
        })
      );
    // Receipts settle identities only. The complete snapshot owns server totals.
    await this.commit(records);
    return updates.map((update) => update.receipt);
  }

  /** Return the receipts written by the local transaction. */
  async applyReceipt(receipt: OperationReceipt): Promise<OperationReceipt[]> {
    this.assertStorage();
    if (!['APPLIED', 'CONFLICT', 'REJECTED'].includes(receipt.status))
      throw new OfflineError('INVALID_RECEIPT');
    return this.database.write(async () => {
      const row = await this.find(OPERATIONS, receipt.operationId);
      if (!row) return [];
      const operation = this.operation(row);
      if (operation.status === 'ABANDONED') return [];
      if (operation.request.type === 'CREATE_WORK_ORDER') {
        const created = receipt.createdWorkOrder;
        if (
          receipt.task ||
          (created &&
            (!Number.isSafeInteger(created.id) ||
              created.id <= 0 ||
              !created.customId)) ||
          (receipt.status === 'APPLIED' &&
            !created &&
            receipt.visibility !== 'WORK_ORDER_UNAVAILABLE') ||
          (receipt.status !== 'APPLIED' && !!created) ||
          (operation.receipt &&
            (operation.receipt.status !== receipt.status ||
              operation.receipt.receivedAt !== receipt.receivedAt ||
              (created &&
                operation.receipt.createdWorkOrder &&
                operation.receipt.createdWorkOrder.id !== created.id)))
        )
          throw new OfflineError('INVALID_RECEIPT');
        await this.commit([
          this.change(row, {
            status: receipt.status,
            receipt: JSON.stringify(receipt),
            snapshot_confirmed: true,
            updated_at: this.now()
          })
        ]);
        return [receipt];
      }
      if (isStatusOperation(operation.request))
        return [await this.applyStatusReceipt(row, operation, receipt)];
      if (isTimeOperation(operation.request))
        return this.applyTimeReceipt(row, operation, receipt);
      if (
        operation.request.type === 'UPDATE_COMMENT' ||
        operation.request.type === 'DELETE_COMMENT'
      ) {
        const request = operation.request;
        if (
          receipt.task || receipt.fileId != null ||
          (receipt.status === 'APPLIED' && receipt.commentId !== request.commentId) ||
          (receipt.status !== 'APPLIED' && receipt.commentId != null)
        ) throw new OfflineError('INVALID_RECEIPT');
        if (operation.receipt &&
          (operation.receipt.status !== receipt.status ||
            operation.receipt.receivedAt !== receipt.receivedAt ||
            operation.receipt.commentId !== receipt.commentId))
          throw new OfflineError('INVALID_RECEIPT');
        const workOrder = await this.find(WORK_ORDERS, String(request.workOrderId));
        const records = [this.change(row, {
          status: receipt.status,
          receipt: JSON.stringify(receipt),
          updated_at: this.now()
        })];
        if (workOrder &&
          (receipt.code === 'ACCESS_REVOKED' || receipt.visibility === 'WORK_ORDER_UNAVAILABLE'))
          records.push(this.change(workOrder, {
            available: false,
            unavailable_reason: 'ACCESS_REVOKED',
            availability_revision: Number(raw(workOrder, 'availability_revision')) + 1
          }));
        await this.commit(records);
        return [receipt];
      }
      // The result is final, but the server re-evaluates comment visibility on
      // receipt reads. This also resolves deletion before the first snapshot.
      if (
        operation.receipt &&
        !isTaskOperation(operation.request) &&
        operation.request.type !== 'CREATE_COMMENT'
      ) {
        if (
          receipt.status !== operation.receipt.status ||
          receipt.receivedAt !== operation.receipt.receivedAt ||
          receipt.fileId !== operation.receipt.fileId
        )
          throw new OfflineError('INVALID_RECEIPT');
        if (
          operation.receipt.visibility === 'FILE_DELETED' ||
          operation.receipt.visibility === receipt.visibility
        )
          return [];
        const settled = {
          ...operation.receipt,
          visibility: receipt.visibility
        };
        await this.applyFileReceipt(row, operation, settled);
        return [settled];
      }
      if (operation.receipt) {
        if (
          operation.request.type !== 'CREATE_COMMENT' ||
          operation.status !== 'APPLIED'
        )
          return [];
        if (
          receipt.status !== 'APPLIED' ||
          receipt.commentId !== operation.receipt.commentId ||
          receipt.receivedAt !== operation.receipt.receivedAt
        )
          throw new OfflineError('INVALID_RECEIPT');
        if (
          operation.receipt.visibility === 'COMMENT_DELETED' ||
          operation.receipt.visibility === receipt.visibility
        )
          return [];
        // Retain the original result; only visibility is mutable.
        receipt = { ...operation.receipt, visibility: receipt.visibility };
      }
      const request = operation.request;
      if (!isTaskOperation(request) && request.type !== 'CREATE_COMMENT') {
        await this.applyFileReceipt(row, operation, receipt);
        return [receipt];
      }
      const workOrder = await this.find(
        WORK_ORDERS,
        String(request.workOrderId)
      );
      const isComment = request.type === 'CREATE_COMMENT';
      if (isComment && receipt.task) throw new OfflineError('INVALID_RECEIPT');
      if (!isComment && receipt.commentId != null)
        throw new OfflineError('INVALID_RECEIPT');
      if (
        isComment &&
        receipt.status === 'APPLIED' &&
        !['VISIBLE', 'COMMENT_DELETED', 'WORK_ORDER_UNAVAILABLE'].includes(
          receipt.visibility || ''
        )
      )
        throw new OfflineError('INVALID_RECEIPT');
      if (
        isTaskOperation(request) &&
        receipt.chainBaseVersion != null &&
        receipt.chainBaseVersion !== request.baseVersion
      )
        throw new OfflineError('INVALID_RECEIPT');
      if (
        isComment &&
        receipt.status === 'APPLIED' &&
        (!Number.isSafeInteger(receipt.commentId) || receipt.commentId! <= 0)
      )
        throw new OfflineError('INVALID_RECEIPT');
      if (
        isComment &&
        operation.serverCommentId != null &&
        receipt.commentId != null &&
        operation.serverCommentId !== receipt.commentId
      )
        throw new OfflineError('INVALID_RECEIPT');
      if (
        isTaskOperation(request) &&
        receipt.task &&
        (receipt.task.id !== request.taskId ||
          !Number.isSafeInteger(receipt.task.version))
      )
        throw new OfflineError('INVALID_RECEIPT');
      const records: Model[] = [
        this.change(row, {
          status: receipt.status,
          receipt: JSON.stringify(receipt),
          updated_at: this.now()
        })
      ];
      const withheld =
        !isComment &&
        !receipt.task &&
        ['APPLIED', 'CONFLICT'].includes(receipt.status);
      if (
        workOrder &&
        (receipt.code === 'ACCESS_REVOKED' ||
          (isComment && receipt.code === 'TARGET_NOT_FOUND') ||
          withheld ||
          receipt.visibility === 'WORK_ORDER_UNAVAILABLE')
      ) {
        records.push(
          this.change(workOrder, {
            available: false,
            unavailable_reason: receipt.code || 'ACCESS_REVOKED',
            availability_revision:
              Number(raw(workOrder, 'availability_revision')) + 1
          })
        );
      }
      if (isComment && workOrder && receipt.visibility === 'COMMENT_DELETED') {
        const snapshot = json<OfflineSnapshot>(workOrder);
        records.push(
          this.change(workOrder, {
            payload: JSON.stringify({
              ...snapshot,
              comments: snapshot.comments.filter(
                (comment) => comment.id !== receipt.commentId
              )
            })
          })
        );
      }
      if (isTaskOperation(request)) {
        const taskRow = await this.find(TASKS, String(request.taskId));
        if (taskRow) {
          const fields: Record<string, string | boolean | null> = {};
          if (
            receipt.task &&
            receipt.task.version >= json<OfflineTask>(taskRow).version
          )
            fields.payload = JSON.stringify(receipt.task);
          if (receipt.code === 'TARGET_NOT_FOUND') {
            fields.available = false;
            fields.unavailable_reason = receipt.code;
          }
          if (Object.keys(fields).length)
            records.push(this.change(taskRow, fields));
        }
      }
      if (isComment && receipt.status === 'APPLIED') {
        for (const id of transferIds(request)) {
          const fileRow = await this.transferFileRow(id);
          if (!fileRow) continue;
          const file = json<LocalFile>(fileRow);
          records.push(
            this.change(fileRow, {
              payload: JSON.stringify({
                ...file,
                workOrderIds: [
                  ...new Set([...file.workOrderIds, request.workOrderId])
                ]
              })
            })
          );
        }
      }
      // Comment acknowledgements are compact. Only a complete snapshot changes the canonical thread.
      await this.commit(records);
      return [receipt];
    });
  }

  async beginAttempt(operationId: string): Promise<LocalOperation> {
    this.assertStorage();
    return this.database.write(async () => {
      const row = await this.find(OPERATIONS, operationId);
      if (!row) throw new OfflineError('OPERATION_MISSING');
      const operation = this.operation(row);
      if (
        !ACTIVE.includes(operation.status) ||
        (operation.request.type !== 'CREATE_WORK_ORDER' &&
          operation.request.workOrderId < 0) ||
        (operation.request.type === 'START_TIMER' &&
          (await this.isTimerStartClosed(operationId)))
      )
        throw new OfflineError('OPERATION_RESOLVED');
      if (
        isStatusOperation(operation.request) &&
        !(await this.canSendStatusOperation(operation))
      )
        throw new OfflineError('OPERATION_BLOCKED');
      await this.commit([
        this.change(row, {
          status: 'SENDING',
          attempt_count: operation.attemptCount + 1,
          updated_at: this.now()
        })
      ]);
      return this.operation(row);
    });
  }

  async markUnknown(operationId: string): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(OPERATIONS, operationId);
      if (row && ACTIVE.includes(raw(row, 'status') as OperationStatus)) {
        await this.commit([
          this.change(row, { status: 'UNKNOWN', updated_at: this.now() })
        ]);
      }
    });
  }

  async getOperation(id: string): Promise<LocalOperation | null> {
    this.assertStorage();
    const row = await this.find(OPERATIONS, id);
    return row ? this.operation(row) : null;
  }

  async uploadHasParent(id: string): Promise<boolean> {
    return (await this.unresolvedRows()).some((row) =>
      transferIds(this.operation(row).request).includes(id)
    );
  }

  async getOperationsToSync(): Promise<LocalOperation[]> {
    this.assertStorage();
    return (await this.unresolvedRows())
      .map((row) => this.operation(row))
      .filter(
        (operation) =>
          ACTIVE.includes(operation.status) &&
          (operation.request.type === 'CREATE_WORK_ORDER' ||
            operation.request.workOrderId > 0)
      );
  }

  async getFileReceiptsToRefresh(): Promise<LocalOperation[]> {
    const ids = new Set(
      (await this.unresolvedRows()).flatMap((row) =>
        transferIds(this.operation(row).request)
      )
    );
    const operations: LocalOperation[] = [];
    for (const id of ids) {
      const operation = await this.getOperation(id);
      if (
        operation?.status === 'APPLIED' &&
        operation.receipt?.visibility !== 'FILE_DELETED'
      )
        operations.push(operation);
    }
    return operations;
  }

  async getCommentReceiptsToRefresh(): Promise<LocalOperation[]> {
    this.assertStorage();
    const rows = await this.collection(OPERATIONS)
      .query(Q.where('task_id', ''), Q.where('status', 'APPLIED'))
      .fetch();
    // An association means the comment was already seen in a complete copy.
    // A confirmed publication with no association still needs either that copy
    // or an authoritative deletion receipt, never another creation request.
    return rows
      .map((row) => this.operation(row))
      .filter(
        (operation) =>
          operation.request.type === 'CREATE_COMMENT' &&
          operation.serverCommentId == null &&
          operation.receipt?.visibility === 'VISIBLE'
      );
  }

  async hasUnresolved(workOrderId?: number): Promise<boolean> {
    this.assertStorage();
    const [drafts, operations] = await Promise.all([
      this.collection(DRAFTS)
        .query(
          ...(workOrderId === undefined
            ? []
            : [Q.where('work_order_id', String(workOrderId))])
        )
        .fetchCount(),
      this.unresolvedRows(undefined, workOrderId)
    ]);
    if (drafts > 0 || operations.length > 0) return true;
    const copies = await this.collection(WORK_ORDERS)
      .query(
        ...(workOrderId === undefined
          ? []
          : [Q.where('id', String(workOrderId))])
      )
      .fetch();
    for (const row of copies) {
      // A confirmed deletion invalidates server timer evidence. Local work was
      // checked above; other unavailability reasons are not proof of deletion.
      if (
        raw(row, 'available') === false &&
        raw(row, 'unavailable_reason') === 'TARGET_NOT_FOUND'
      )
        continue;
      const snapshot = json<OfflineSnapshot>(row);
      const running = this.primaryLabor(snapshot);
      const timeOperations = (await this.timeRows(snapshot.workOrder.id)).map(
        (item) => this.operation(item)
      );
      const statusStops = (await this.statusOperations(snapshot.workOrder.id))
        .filter((op) => op.status === 'APPLIED')
        .flatMap((op) => op.receipt?.statusResult?.stoppedTimerRuns || []);
      const stoppedRun = (
        laborId: number,
        runId: string | null | undefined,
        version: number
      ) =>
        statusStops.some(
          (run) => run.laborId === laborId && run.timerRunId === runId
        ) ||
        timeOperations.some(
          (op) =>
            op.request.type === 'STOP_TIMER' &&
            op.status === 'APPLIED' &&
            op.receipt?.timeResult?.laborId === laborId &&
            op.receipt.timeResult.timerRunId === runId &&
            op.receipt.timeResult.laborVersion >= version
        );
      if (
        running?.status === 'RUNNING' &&
        !stoppedRun(running.id, running.timerRunId, running.version)
      )
        return true;
      // A durable START receipt also proves a live run when its snapshot refresh failed.
      for (const op of timeOperations) {
        const result = op.receipt?.timeResult;
        if (
          op.request.type !== 'START_TIMER' ||
          op.status !== 'APPLIED' ||
          !result?.timerRunId ||
          result.closedWithoutActivation ||
          op.receipt?.visibility === 'LABOR_DELETED' ||
          stoppedRun(result.laborId, result.timerRunId, result.laborVersion)
        )
          continue;
        const canonical = snapshot.labors?.find(
          (labor) => labor.id === result.laborId
        );
        if (
          !canonical ||
          canonical.version < result.laborVersion ||
          (canonical.status === 'RUNNING' &&
            canonical.timerRunId === result.timerRunId)
        )
          return true;
      }
    }
    return false;
  }

  async getRetirementCandidates(
    mode: 'closure' | 'capacity'
  ): Promise<number[]> {
    this.assertStorage();
    const rows = await this.collection(WORK_ORDERS)
      .query(Q.where('available', true))
      .fetch();
    return rows
      .map((row) => json<StoredSnapshot>(row))
      .filter(
        (copy) =>
          copy.workOrder.id > 0 &&
          copy.workOrder.status === 'COMPLETE' &&
          (mode === 'closure'
            ? !!copy.removeAfterOperationId
            : !copy.keepCompletedCopy)
      )
      .sort(
        (a, b) =>
          Date.parse(a.workOrder.completedOn || a.preparedAt) -
            Date.parse(b.workOrder.completedOn || b.preparedAt) ||
          a.workOrder.id - b.workOrder.id
      )
      .map((copy) => copy.workOrder.id);
  }

  async removePreparation(
    workOrderId: number,
    mode: PreparationRemoval = 'explicit',
    allowed = () => true
  ): Promise<boolean> {
    this.assertStorage();
    return this.database.write(async () => {
      const id = String(workOrderId);
      const [
        workOrder,
        tasks,
        operations,
        drafts,
        cleanup,
        files,
        assets,
        queue
      ] = await Promise.all([
        this.find(WORK_ORDERS, String(workOrderId)),
        this.collection(TASKS).query(Q.where('work_order_id', id)).fetch(),
        this.collection(OPERATIONS).query(Q.where('work_order_id', id)).fetch(),
        this.collection(DRAFTS).query(Q.where('work_order_id', id)).fetch(),
        this.find('offline_cleanup', id),
        this.collection(FILES).query().fetch(),
        this.collection(ASSETS)
          .query(Q.where('id', Q.notEq('access')))
          .fetch(),
        this.readPreparationQueue()
      ]);
      const snapshot = workOrder && json<StoredSnapshot>(workOrder);
      const localCreation = snapshot?.creation;
      const creationRow = localCreation
        ? await this.find(OPERATIONS, localCreation.operationId)
        : null;
      if (workOrderId < 0) {
        if (
          mode !== 'explicit' ||
          !localCreation ||
          raw(workOrder, 'available') ||
          raw(workOrder, 'unavailable_reason') !== 'TARGET_NOT_FOUND'
        )
          return false;
        if (!creationRow || this.operation(creationRow).receipt?.status !== 'APPLIED')
          return false;
      }
      if (mode !== 'explicit' || localCreation) {
        if (!workOrder || !allowed()) return false;
        if (mode === 'closure' || mode === 'capacity') {
          if (
            !raw(workOrder, 'available') ||
            snapshot.workOrder.status !== 'COMPLETE' ||
            snapshot.labors?.some((labor) => labor.status === 'RUNNING')
          )
            return false;
          if (mode === 'capacity' && snapshot.keepCompletedCopy) return false;
          if (mode === 'closure') {
            const row = operations.find(
              (op) => op.id === snapshot.removeAfterOperationId
            );
            const close = row && this.operation(row);
            if (
              !close ||
              close.status !== 'APPLIED' ||
              !close.snapshotConfirmed ||
              close.receipt?.statusResult?.status !== 'COMPLETE' ||
              close.receipt.statusResult.revision !==
                snapshot.timerStatusRevision
            )
              return false;
          }
        }
        if (
          (await this.hasUnresolved(workOrderId)) ||
          operations.some((row) => waitsForSnapshot(this.operation(row))) ||
          files.some((row) => {
            const file = json<LocalFile>(row);
            return (
              file.importWorkOrderId === workOrderId &&
              (!!localCreation || !!file.target) &&
              file.serverFileId == null &&
              file.status !== 'DELETING'
            );
          })
        ) {
          if (mode === 'explicit') throw new OfflineError('WORK_PENDING');
          return false;
        }
      }
      if (!allowed()) return false;
      // A request for an already imported copy can survive a crash before it is acknowledged.
      if (
        queue.requests.some((request) => request.workOrderId === workOrderId)
      ) {
        queue.requests = queue.requests.filter(
          (request) => request.workOrderId !== workOrderId
        );
        await this.database.localStorage.set(PREPARATION_QUEUE_KEY, queue);
      }
      if (!allowed()) return false;
      const references: Model[] = [];
      for (const row of files) {
        const file = json<LocalFile>(row);
        if (file.workOrderIds.includes(workOrderId))
          references.push(
            this.change(row, {
              payload: JSON.stringify({
                ...file,
                workOrderIds: file.workOrderIds.filter(
                  (id) => id !== workOrderId
                )
              })
            })
          );
      }
      for (const row of assets) {
        const copy = json<AssetCopy>(row);
        if (!copy.refs.includes(workOrderId)) continue;
        const refs = copy.refs.filter((id) => id !== workOrderId);
        references.push(
          refs.length
            ? this.change(row, { payload: JSON.stringify({ ...copy, refs }) })
            : row.prepareDestroyPermanently()
        );
      }
      const shouldRelease =
        workOrderId > 0 && !cleanup && (!localCreation || localCreation.prepared);
      const creationKey = creationRow && String(raw(creationRow, 'work_order_id'));
      const settledCreations = creationKey?.startsWith(CREATION_PREFIX)
        ? await this.collection(OPERATIONS)
            .query(
              Q.where('work_order_id', creationKey),
              Q.where('status', Q.oneOf(['APPLIED', 'ABANDONED']))
            )
            .fetch()
        : [];
      if (!allowed()) return false;
      await this.commit([
        ...references,
        ...[
          ...(workOrder ? [workOrder] : []),
          ...drafts,
          ...tasks,
          ...operations,
          ...settledCreations
        ].map((row) => row.prepareDestroyPermanently()),
        ...(shouldRelease
          ? [
              this.create('offline_cleanup', String(workOrderId), {
                created_at: this.now(),
                kind: 'REMOVAL',
                token: null
              })
            ]
          : [])
      ]);
      return true;
    });
  }

  async getPendingReleases(): Promise<number[]> {
    this.assertStorage();
    return (await this.collection('offline_cleanup').query().fetch()).map(
      (row) => Number(row.id)
    );
  }

  async acknowledgeRelease(workOrderId: number): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find('offline_cleanup', String(workOrderId));
      if (row) await this.commit([row.prepareDestroyPermanently()]);
    });
  }

  async getTask(taskId: number, field: TaskField = 'value'): Promise<TaskView> {
    this.assertStorage();
    return this.database.read(async () => {
      const [taskRow, allOperations] = await Promise.all([
        this.find(TASKS, String(taskId)),
        this.unresolvedRows(taskId)
      ]);
      const workOrder = taskRow
        ? await this.find(WORK_ORDERS, String(raw(taskRow, 'work_order_id')))
        : null;
      const available = !!(
        workOrder &&
        raw(workOrder, 'available') &&
        taskRow &&
        raw(taskRow, 'available')
      );
      const operations = allOperations
        .map((row) => this.operation(row))
        .filter((op) => operationField(op.request) === field);
      let operation = operations[operations.length - 1] || null;
      if (!operation) {
        const applied = await this.collection(OPERATIONS)
          .query(
            Q.where('task_id', String(taskId)),
            Q.where('status', 'APPLIED'),
            Q.sortBy('updated_at', Q.desc)
          )
          .fetch();
        operation =
          applied
            .map((row) => this.operation(row))
            .find((op) => operationField(op.request) === field) || null;
      }
      if (operation)
        operation = {
          ...operation,
          blockedReason: await this.blockedReason(operation)
        };
      const serverTask = available ? json<OfflineTask>(taskRow!) : null;
      const userId = this.identity().userId;
      return {
        serverTask,
        task: serverTask
          ? {
              ...serverTask,
              [field]:
                operation && operation.status !== 'APPLIED'
                  ? operationText(operation.request)
                  : serverTask[field]
            }
          : null,
        draft: null,
        operation: available ? operation : null,
        available,
        unavailableReason: available
          ? null
          : String(
              (workOrder && raw(workOrder, 'unavailable_reason')) ||
                (taskRow && raw(taskRow, 'unavailable_reason')) ||
                'TARGET_UNAVAILABLE'
            ),
        canEdit: !!(
          available &&
          json<OfflineSnapshot>(workOrder!).canEdit &&
          (field === 'notes' ||
            !serverTask?.taskBase.user ||
            serverTask.taskBase.user.id === userId)
        )
      };
    });
  }

  async getCommentDraft(workOrderId: number): Promise<CommentDraft | null> {
    this.assertStorage();
    const workOrder = await this.find(WORK_ORDERS, String(workOrderId));
    if (!workOrder || !raw(workOrder, 'available')) return null;
    const row = await this.find(DRAFTS, commentDraftId(workOrderId));
    return row ? json<CommentDraft>(row) : null;
  }

  async getCommentOperations(workOrderId: number): Promise<LocalOperation[]> {
    this.assertStorage();
    const workOrder = await this.find(WORK_ORDERS, String(workOrderId));
    if (!workOrder || !raw(workOrder, 'available')) return [];
    const rows = await this.collection(OPERATIONS)
      .query(
        Q.where('work_order_id', String(workOrderId)),
        Q.where('task_id', ''),
        Q.sortBy('created_at', Q.asc)
      )
      .fetch();
    return rows
      .map((row) => this.operation(row))
      .filter(
        (op) =>
          op.request.type === 'CREATE_COMMENT' &&
          op.status !== 'ABANDONED' &&
          op.serverCommentId == null &&
          (op.status !== 'APPLIED' ||
            (op.serverCommentId == null &&
              op.receipt?.visibility === 'VISIBLE'))
      );
  }

  async getWorkOrderProjection(
    workOrderId: number
  ): Promise<PreparedWorkOrderView | null> {
    this.assertStorage();
    return this.database.read(async () => {
      const row = await this.find(WORK_ORDERS, String(workOrderId));
      if (!row) return null;
      const available = !!raw(row, 'available');
      const snapshot = available ? json<OfflineSnapshot>(row) : null;
      const [tasks, operationRows, commentRows] = available
        ? await Promise.all([
            this.collection(TASKS)
              .query(
                Q.where('work_order_id', String(workOrderId)),
                Q.where('available', true)
              )
              .fetch(),
            this.unresolvedRows(undefined, workOrderId),
            this.collection(OPERATIONS)
              .query(Q.where('work_order_id', String(workOrderId)),
                Q.sortBy('created_at', Q.asc))
              .fetch()
          ])
        : [[], [], []];
      const operations = new Map<string, LocalOperation>();
      operationRows.forEach((row) => {
        const operation = this.operation(row);
        if (isTaskOperation(operation.request))
          operations.set(
            draftId(
              operation.request.taskId,
              operationField(operation.request) as TaskField
            ),
            operation
          );
      });
      const projectedTasks = tasks.map((row) => {
        const server = json<OfflineTask>(row);
        const projected = { ...server };
        for (const field of ['value', 'notes'] as TaskField[]) {
          const id = draftId(server.id, field);
          const operation = operations.get(id);
          projected[field] = operation
            ? operationText(operation.request)
            : String(server[field] ?? '');
        }
        return projected;
      });
      const commentMutations = commentRows
        .map((row) => this.operation(row))
        .filter((operation) =>
          (operation.request.type === 'UPDATE_COMMENT' ||
            operation.request.type === 'DELETE_COMMENT') &&
          (UNRESOLVED.includes(operation.status) ||
            (operation.status === 'APPLIED' && !operation.snapshotConfirmed))
        );
      const projectedComments = [...(snapshot?.comments || [])];
      for (const operation of commentMutations) {
        if (!ACTIVE.includes(operation.status) &&
          !(operation.status === 'APPLIED' && !operation.snapshotConfirmed)) continue;
        const request = operation.request;
        if (request.type === 'DELETE_COMMENT') {
          const index = projectedComments.findIndex((comment) => comment.id === request.commentId);
          if (index >= 0) projectedComments.splice(index, 1);
        } else if (request.type === 'UPDATE_COMMENT') {
          const index = projectedComments.findIndex((comment) => comment.id === request.commentId);
          if (index >= 0) projectedComments[index] = {
            ...projectedComments[index], content: request.content
          };
        }
      }
      return {
        id: workOrderId,
        workOrder: snapshot?.workOrder || null,
        tasks: projectedTasks,
        comments: projectedComments,
        history: snapshot?.history || [],
        canEdit: !!snapshot?.canEdit,
        canComment: !!(snapshot?.canComment ?? snapshot?.canEdit),
        labors: snapshot?.labors || [],
        timePermissions: snapshot?.timePermissions || NO_TIME_PERMISSIONS,
        timerStatusRevision: snapshot?.timerStatusRevision || 0,
        commentDraft: available
          ? await this.getCommentDraft(workOrderId)
          : null,
        commentOperations: available
          ? await this.getCommentOperations(workOrderId)
          : [],
        commentMutations,
        preparedAt: String(raw(row, 'prepared_at')),
        available,
        unavailableReason: available
          ? null
          : String(raw(row, 'unavailable_reason') || 'TARGET_UNAVAILABLE')
      };
    });
  }

  private workOrderSummary(row: Model): PreparedWorkOrderSummary {
    const available = !!raw(row, 'available');
    const snapshot = json<StoredSnapshot>(row);
    return {
      id: Number(row.id),
      available,
      workOrder: available ? snapshot.workOrder : null,
      creation: snapshot.creation && {
        operationId: snapshot.creation.operationId,
        localId: snapshot.creation.localId,
        prepared: snapshot.creation.prepared
      },
      preparedAt: String(raw(row, 'prepared_at')),
      unavailableReason: available
        ? null
        : String(raw(row, 'unavailable_reason') || 'TARGET_UNAVAILABLE')
    };
  }

  async getPreparedWorkOrderSummaries(): Promise<PreparedWorkOrderSummary[]> {
    this.assertStorage();
    return (await this.collection(WORK_ORDERS).query().fetch()).map((row) =>
      this.workOrderSummary(row)
    );
  }

  observePreparedWorkOrderSummaries() {
    return this.collection(WORK_ORDERS)
      .query()
      .observeWithColumns([
        'payload',
        'available',
        'unavailable_reason',
        'prepared_at'
      ])
      .pipe(
        map((rows) => {
          this.assertStorage();
          return rows.map((row) => this.workOrderSummary(row));
        })
      );
  }

  observePreparationsMissingFiles() {
    return combineLatest([
      this.collection(WORK_ORDERS)
        .query(Q.where('available', true))
        .observeWithColumns(['payload']),
      this.collection(FILES).query().observeWithColumns(['payload'])
    ]).pipe(
      map(([copies, files]) => {
        this.assertStorage();
        const ready = new Set(
          files
            .map((row) => json<LocalFile>(row))
            .filter((file) => file.status === 'READY')
            .map((file) => file.serverFileId)
        );
        return new Set(
          copies
            .map((row) => json<OfflineSnapshot>(row))
            .filter((copy) =>
              [...this.snapshotFileIds(copy)].some((id) => !ready.has(id))
            )
            .map((copy) => copy.workOrder.id)
        );
      })
    );
  }

  /** The list needs just a badge and a proposed status, even for large preparations. */
  observeWorkOrderActivity() {
    return this.collection(OPERATIONS)
      .query(
        Q.or(
          Q.where('status', Q.oneOf(UNRESOLVED)),
          Q.and(
            Q.where('status', 'APPLIED'),
            Q.where('snapshot_confirmed', Q.notEq(true))
          )
        ),
        Q.sortBy('submitted_revision', Q.asc)
      )
      .observeWithColumns(['status', 'request', 'snapshot_confirmed'])
      .pipe(
        map((rows) => {
          this.assertStorage();
          const byId = new Map<number, WorkOrderActivity>();
          for (const row of rows) {
            const state = raw(row, 'status') as OperationStatus;
            const id = Number(raw(row, 'work_order_id'));
            const activity = byId.get(id) || {
              badge: 'offline_badge_prepared'
            };
            if (state === 'CONFLICT') activity.badge = 'offline_badge_conflict';
            else if (
              state === 'REJECTED' &&
              activity.badge !== 'offline_badge_conflict'
            )
              activity.badge = 'offline_badge_refused';
            else if (
              ACTIVE.includes(state) &&
              activity.badge === 'offline_badge_prepared'
            )
              activity.badge = 'offline_badge_pending';
            if (ACTIVE.includes(state) || state === 'APPLIED') {
              const request = this.operation(row).request;
              if (isStatusOperation(request))
                activity.status = request.statusChange.status;
            }
            byId.set(id, activity);
          }
          return byId;
        })
      );
  }

  async getPendingWork(workOrderId?: number): Promise<PendingWork[]> {
    this.assertStorage();
    const conditions =
      workOrderId === undefined
        ? []
        : [Q.where('work_order_id', String(workOrderId))];
    const [drafts, rows] = await Promise.all([
      this.collection(DRAFTS)
        .query(...conditions)
        .fetch(),
      this.collection(OPERATIONS)
        .query(
          ...conditions,
          Q.sortBy('submitted_revision', Q.asc),
          Q.sortBy('created_at', Q.asc)
        )
        .fetch()
    ]);
    const items: PendingWork[] = [];
    for (const row of drafts) {
      if (String(raw(row, 'work_order_id')).startsWith(CREATION_PREFIX))
        continue;
      const draft = json<
        | TaskDraft
        | CommentDraft
        | AttachmentDraft
        | TimerDraft
        | ManualTimeDraft
        | StatusDraft
      >(row);
      if ('kind' in draft && draft.kind === 'STATUS') {
        const target = await this.getWorkOrderProjection(draft.workOrderId);
        items.push({
          kind: 'DRAFT',
          id: draft.id,
          workOrderId: draft.workOrderId,
          field: 'status',
          draftRevision: draft.revision,
          targetAvailable: !!target?.available,
          reason: target?.unavailableReason || null,
          canAbandon: true,
          ...(target?.available ? { value: draft.status } : {})
        });
        continue;
      }
      if (
        'kind' in draft &&
        (draft.kind === 'TIMER' || draft.kind === 'MANUAL_TIME')
      ) {
        const target = await this.getWorkOrderProjection(draft.workOrderId);
        const start =
          draft.kind === 'TIMER' && draft.startOperationId
            ? await this.getOperation(draft.startOperationId)
            : null;
        items.push({
          kind: 'DRAFT',
          id: draft.id,
          workOrderId: draft.workOrderId,
          field: 'time',
          activeTimer: draft.kind === 'TIMER' && !draft.endedAt,
          draftRevision: draft.revision,
          targetAvailable: !!target?.available,
          reason: target?.unavailableReason || null,
          canAbandon:
            draft.kind === 'MANUAL_TIME' ||
            (start
              ? this.canAbandonKnownOperation(start) ||
                (!!draft.reviewOperationId && start.status === 'APPLIED')
              : !draft.timerRunId || !!draft.reviewOperationId),
          ...(target?.available ? { value: draft.startedAt } : {})
        });
        continue;
      }
      const comment = 'kind' in draft && draft.kind === 'COMMENT';
      const attachments = 'kind' in draft && draft.kind === 'ATTACHMENTS';
      const field = comment
        ? 'comment'
        : attachments
        ? 'attachments'
        : (draft as TaskDraft).field || 'value';
      const target =
        attachments && (draft as AttachmentDraft).taskId != null
          ? await this.getTask((draft as AttachmentDraft).taskId!, 'notes')
          : comment || attachments
          ? await this.getWorkOrderProjection(draft.workOrderId)
          : await this.getTask((draft as TaskDraft).taskId, field as TaskField);
      items.push({
        kind: 'DRAFT',
        id: draft.id,
        workOrderId: draft.workOrderId,
        taskId: comment ? undefined : (draft as TaskDraft).taskId,
        field,
        draftRevision: draft.revision,
        targetAvailable: !!target?.available,
        reason:
          target?.unavailableReason ||
          (!comment && !attachments && (draft as TaskDraft).blockedReason) ||
          null,
        canAbandon: true,
        ...(target?.available
          ? {
              label:
                comment || attachments
                  ? undefined
                  : (target as TaskView).task?.taskBase.label,
              value: comment
                ? (draft as CommentDraft).content
                : attachments
                ? ''
                : (draft as TaskDraft).value
            }
          : {})
      });
    }
    for (const row of rows) {
      const operation = this.operation(row);
      const request = operation.request;
      if (request.type === 'CREATE_WORK_ORDER') continue;
      const commentMutation =
        request.type === 'UPDATE_COMMENT' || request.type === 'DELETE_COMMENT';
      if (
        !UNRESOLVED.includes(operation.status) &&
        !waitsForSnapshot(operation)
      )
        continue;
      const field = operationField(request);
      const wo = await this.find(WORK_ORDERS, String(request.workOrderId));
      const taskId = 'taskId' in request ? request.taskId : null;
      const taskRow = taskId ? await this.find(TASKS, String(taskId)) : null;
      const available =
        !!wo &&
        !!raw(wo, 'available') &&
        (!taskId || (!!taskRow && !!raw(taskRow, 'available')));
      const unavailableRow = wo && !raw(wo, 'available') ? wo : taskRow;
      const fileIds = transferIds(request);
      const fileNames =
        available && field === 'attachments'
          ? await Promise.all(
              fileIds.map(async (id) => (await this.getTransferFile(id))?.name)
            )
          : [];
      items.push({
        kind: 'OPERATION',
        operationType: request.type,
        id: operation.id,
        workOrderId: request.workOrderId,
        taskId: 'taskId' in request ? request.taskId : undefined,
        commentId: commentMutation ? request.commentId : undefined,
        field,
        status: operation.status,
        attemptCount: operation.attemptCount,
        targetAvailable: available,
        reason:
          (!available &&
            unavailableRow &&
            String(
              raw(unavailableRow, 'unavailable_reason') || 'TARGET_UNAVAILABLE'
            )) ||
          (await this.blockedReason(operation)) ||
          operation.receipt?.code ||
          null,
        canAbandon: isTimeOperation(request)
          ? await this.canAbandonTimeOperation(operation)
          : this.canAbandonKnownOperation(operation),
        ...(available
          ? {
              label: !isTaskOperation(request)
                ? undefined
                : json<OfflineTask>(taskRow).taskBase.label,
              ...(isStatusOperation(request)
                ? { oldValue: json<OfflineSnapshot>(wo).workOrder.status }
                : {}),
              ...(isTimeOperation(request) && request.time.endedAt
                ? {
                    minutes:
                      (Date.parse(request.time.endedAt) -
                        Date.parse(request.time.startedAt)) /
                      60000
                  }
                : {}),
              ...(isTimeOperation(request)
                ? { periodId: request.time.periodId }
                : {}),
              ...(fileIds.length ? { fileIds } : {}),
              value:
                fileNames.filter(Boolean).join(', ') || operationText(request)
            }
          : {})
      });
    }
    return items;
  }

  /** Explicit review returns a resolved submission to a draft; never replays it. */
  async restoreFileOperation(
    operationId: string,
    expectedDraftRevision: number | null,
    expectedImageId?: number | null
  ): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(OPERATIONS, operationId);
      if (!row) throw new OfflineError('OPERATION_MISSING');
      const operation = this.operation(row),
        request = operation.request;
      if (
        ![
          'CREATE_COMMENT',
          'ADD_TASK_IMAGES',
          'UPDATE_WORK_ORDER_ATTACHMENTS'
        ].includes(request.type)
      )
        throw new OfflineError('INVALID_VALUE');
      if (
        !['REJECTED', 'CONFLICT'].includes(operation.status) &&
        !(
          operation.status === 'QUEUED' &&
          operation.attemptCount === 0 &&
          (await this.blockedReason(operation))
        )
      )
        throw new OfflineError('RESULT_UNKNOWN');
      const taskId =
        request.type === 'ADD_TASK_IMAGES' ? request.taskId : undefined;
      const workOrder = await this.fileTarget(request.workOrderId, {
        kind:
          request.type === 'CREATE_COMMENT'
            ? 'COMMENT'
            : taskId
            ? 'TASK'
            : 'WORK_ORDER',
        taskId
      });
      const id =
        request.type === 'CREATE_COMMENT'
          ? commentDraftId(request.workOrderId)
          : attachmentDraftId(request.workOrderId, taskId);
      const previous = await this.find(DRAFTS, id);
      // A newer composition is never overwritten or silently combined.
      if (
        (previous ? Number(raw(previous, 'revision')) : null) !==
          expectedDraftRevision ||
        previous
      )
        throw new OfflineError('DRAFT_CHANGED');
      const imageId =
        json<OfflineSnapshot>(workOrder).workOrder.image?.id ?? null;
      if (
        request.type === 'UPDATE_WORK_ORDER_ATTACHMENTS' &&
        request.imageChange &&
        (expectedImageId === undefined || expectedImageId !== imageId)
      )
        throw new OfflineError('SERVER_CHANGED');
      const fileIds: string[] = [],
        dependencyRows: Model[] = [];
      for (const transferId of transferIds(request)) {
        const transfer = await this.find(OPERATIONS, transferId);
        if (!transfer) throw new OfflineError('OPERATION_MISSING');
        const dependency = this.operation(transfer);
        if (
          dependency.attemptCount > 0 &&
          ['UNKNOWN', 'SENDING', 'QUEUED'].includes(dependency.status)
        )
          throw new OfflineError('RESULT_UNKNOWN');
        const fileRow = await this.transferFileRow(transferId);
        if (!fileRow || json<LocalFile>(fileRow).status === 'DELETING')
          throw new OfflineError('FILE_NOT_READY');
        fileIds.push(fileRow.id);
        if (
          dependency.status !== 'APPLIED' &&
          dependency.status !== 'ABANDONED'
        )
          dependencyRows.push(
            this.change(transfer, {
              status: 'ABANDONED',
              updated_at: this.now()
            })
          );
      }
      const clock = await this.nextDraftRevision();
      const common = {
        id,
        workOrderId: request.workOrderId,
        revision: clock.revision,
        updatedAt: this.now()
      };
      const draft: CommentDraft | AttachmentDraft =
        request.type === 'CREATE_COMMENT'
          ? { ...common, kind: 'COMMENT', content: request.content, fileIds }
          : {
              ...common,
              kind: 'ATTACHMENTS',
              taskId,
              fileIds:
                request.type === 'UPDATE_WORK_ORDER_ATTACHMENTS' &&
                request.imageChange
                  ? fileIds.slice(0, -1)
                  : fileIds,
              ...(request.type === 'UPDATE_WORK_ORDER_ATTACHMENTS' &&
              request.imageChange
                ? { imageFileId: fileIds[fileIds.length - 1] }
                : {}),
              baseImageId: imageId
            };
      await this.commit([
        this.clockChange(clock),
        ...dependencyRows,
        this.create(DRAFTS, id, {
          work_order_id: String(request.workOrderId),
          task_id: taskId ? String(taskId) : '',
          payload: JSON.stringify(draft),
          revision: clock.revision
        }),
        this.change(row, { status: 'ABANDONED', updated_at: this.now() })
      ]);
    });
  }

  private async fileTarget(workOrderId: number, target: FileTarget) {
    const workOrder = await this.usableWorkOrder(workOrderId, true);
    if (target.kind === 'TASK') {
      if (!target.taskId) throw new OfflineError('TARGET_UNAVAILABLE');
      await this.usableTask(workOrderId, target.taskId, true, 'notes');
    }
    return workOrder;
  }

  private fileDraftId(workOrderId: number, target: FileTarget) {
    return target.kind === 'COMMENT'
      ? commentDraftId(workOrderId)
      : attachmentDraftId(workOrderId, target.taskId);
  }

  async getAttachmentDraft(
    workOrderId: number,
    taskId?: number
  ): Promise<AttachmentDraft | null> {
    this.assertStorage();
    const workOrder = await this.find(WORK_ORDERS, String(workOrderId));
    if (!workOrder || !raw(workOrder, 'available')) return null;
    if (taskId != null) {
      const task = await this.find(TASKS, String(taskId));
      if (
        !task ||
        !raw(task, 'available') ||
        raw(task, 'work_order_id') !== String(workOrderId)
      )
        return null;
    }
    const row = await this.find(DRAFTS, attachmentDraftId(workOrderId, taskId));
    return row ? json<AttachmentDraft>(row) : null;
  }

  /** Reserve the selected file and its exact draft revision before copying bytes. */
  async putFile(file: LocalFile): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(FILES, file.id);
      if (row && json<LocalFile>(row).status === 'DELETING')
        throw new OfflineError('FILE_REMOVED');
      // Filesystem completions may be older than a snapshot/receipt update.
      // Only the SQLite writer owns live references and transfer associations.
      const current = row ? json<LocalFile>(row) : null;
      const next = current
        ? {
            ...file,
            workOrderIds: current.workOrderIds,
            transferIds: current.transferIds,
            serverFileId: current.serverFileId ?? file.serverFileId
          }
        : file;
      const fields = {
        payload: JSON.stringify(next),
        server_file_id: next.serverFileId ?? null
      };
      await this.commit([
        row ? this.change(row, fields) : this.create(FILES, file.id, fields)
      ]);
    });
  }

  async allFiles(): Promise<LocalFile[]> {
    this.assertStorage();
    return (await this.collection(FILES).query().fetch()).map((row) =>
      json<LocalFile>(row)
    );
  }

  private async fileVisible(file: LocalFile): Promise<boolean> {
    if (file.target?.kind === 'TASK') {
      const task = await this.find(TASKS, String(file.target.taskId));
      if (!task || !raw(task, 'available')) return false;
    }
    const ids = new Set([
      ...file.workOrderIds,
      ...(file.importWorkOrderId ? [file.importWorkOrderId] : [])
    ]);
    for (const id of ids) {
      const row = await this.find(WORK_ORDERS, String(id));
      if (row && raw(row, 'available')) return true;
    }
    return false;
  }

  async getFiles(ids: string[]): Promise<LocalFile[]> {
    this.assertStorage();
    const files: LocalFile[] = [];
    for (const id of ids) {
      const row = await this.transferFileRow(id);
      if (!row) continue;
      const file = json<LocalFile>(row);
      if (file.status === 'DELETING' || !(await this.fileVisible(file)))
        continue;
      const transfer = await this.getOperation(
        file.transferIds?.[file.transferIds.length - 1] || id
      );
      files.push({ ...file, transferStatus: transfer?.status });
    }
    return files;
  }

  async getServerFile(
    workOrderId: number,
    serverFileId: number
  ): Promise<LocalFile | null> {
    const workOrder = await this.find(WORK_ORDERS, String(workOrderId));
    if (!workOrder || !raw(workOrder, 'available')) return null;
    const rows = await this.collection(FILES)
      .query(Q.where('server_file_id', serverFileId))
      .fetch();
    return (
      rows
        .map((row) => json<LocalFile>(row))
        .filter(
          (file) =>
            file.status !== 'DELETING' &&
            file.workOrderIds.includes(workOrderId)
        )
        .sort(
          (a, b) =>
            (a.status === 'READY' ? 0 : a.status === 'IMPORTING' ? 1 : 2) -
            (b.status === 'READY' ? 0 : b.status === 'IMPORTING' ? 1 : 2)
        )[0] || null
    );
  }

  async removeDraftFile(
    workOrderId: number,
    target: FileTarget,
    fileId: string,
    expectedRevision: number
  ): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      await this.fileTarget(workOrderId, target);
      const row = await this.find(
        DRAFTS,
        this.fileDraftId(workOrderId, target)
      );
      if (!row || Number(raw(row, 'revision')) !== expectedRevision)
        throw new OfflineError('DRAFT_CHANGED');
      const draft = json<CommentDraft | AttachmentDraft>(row);
      const clock = await this.nextDraftRevision();
      const next = {
        ...draft,
        fileIds: (draft.fileIds || []).filter((id) => id !== fileId),
        revision: clock.revision,
        updatedAt: this.now(),
        ...(draft.kind === 'ATTACHMENTS' && draft.imageFileId === fileId
          ? { imageFileId: undefined }
          : {})
      };
      const empty =
        next.kind === 'ATTACHMENTS' &&
        !next.fileIds.length &&
        !next.imageFileId;
      await this.commit([
        this.clockChange(clock),
        empty
          ? row.prepareDestroyPermanently()
          : this.change(row, {
              payload: JSON.stringify(next),
              revision: clock.revision
            })
      ]);
    });
  }

  private async transferFileRow(id: string): Promise<Model | null> {
    const direct = await this.find(FILES, id);
    if (direct) return direct;
    return (
      (await this.collection(FILES).query().fetch()).find((row) =>
        json<LocalFile>(row).transferIds?.includes(id)
      ) || null
    );
  }
  async getTransferFile(id: string): Promise<LocalFile | null> {
    this.assertStorage();
    const row = await this.transferFileRow(id);
    return row ? json<LocalFile>(row) : null;
  }

  private async prepareTransfers(
    workOrderId: number,
    target: FileTarget,
    ids: string[],
    revision: number
  ): Promise<{ records: () => Model[]; ids: string[] }> {
    if (new Set(ids).size !== ids.length)
      throw new OfflineError('FILE_IDENTITY');
    const requests: OperationRequest[] = [],
      files: { row: Model; file: LocalFile }[] = [],
      transfers: string[] = [];
    for (const id of ids) {
      const row = await this.find(FILES, id);
      const file = row ? json<LocalFile>(row) : null;
      if (
        !file ||
        file.status !== 'READY' ||
        !/^[a-f0-9]{64}$/.test(file.sha256)
      )
        throw new OfflineError('FILE_NOT_READY');
      if (
        file.importWorkOrderId !== workOrderId ||
        file.target?.kind !== target.kind ||
        file.target?.taskId !== target.taskId
      )
        throw new OfflineError('FILE_IDENTITY');
      const previousId =
        file.transferIds?.[file.transferIds.length - 1] || file.id;
      const previous = await this.getOperation(previousId);
      if (
        previous?.status === 'APPLIED' &&
        previous.receipt?.visibility !== 'FILE_DELETED'
      ) {
        transfers.push(previous.id);
        continue;
      }
      if (
        previous &&
        !['REJECTED', 'ABANDONED', 'CONFLICT'].includes(previous.status) &&
        previous.receipt?.visibility !== 'FILE_DELETED'
      )
        throw new OfflineError('RESULT_UNKNOWN');
      const transferId = previous ? this.options.uuid() : file.id;
      transfers.push(transferId);
      requests.push({
        ...this.identity(),
        operationId: transferId,
        workOrderId,
        type: 'UPLOAD_FILE',
        target: target.kind,
        ...(target.taskId ? { taskId: target.taskId } : {}),
        name: file.name,
        mimeType: file.mimeType,
        size: file.size,
        sha256: file.sha256,
        fileType: file.mimeType.startsWith('image/') ? 'IMAGE' : 'OTHER',
        occurredAt: new Date(this.now()).toISOString()
      });
      files.push({
        row: row!,
        file: {
          ...file,
          transferIds: [...new Set([...(file.transferIds || []), transferId])]
        }
      });
    }
    return {
      ids: transfers,
      records: () => [
        ...requests.map((request) => this.createOperation(request, revision)),
        ...files.map(({ row, file }) =>
          this.change(row, { payload: JSON.stringify(file) })
        )
      ]
    };
  }

  async commitAttachments(
    workOrderId: number,
    target: FileTarget,
    selected: string[],
    baseImageId: number | null,
    expectedRevision: number | null
  ): Promise<LocalOperation> {
    this.assertStorage();
    return this.database.write(async () => {
      const taskId = target.taskId;
      await this.fileTarget(workOrderId, target);
      const row = await this.find(
        DRAFTS,
        attachmentDraftId(workOrderId, taskId)
      );
      if ((row ? Number(raw(row, 'revision')) : null) !== expectedRevision)
        throw new OfflineError('DRAFT_CHANGED');
      const reviewed = row ? json<AttachmentDraft>(row) : null;
      const clock = await this.nextDraftRevision();
      const fileIds = [
        ...(reviewed?.fileIds ?? []),
        ...(target.image ? [] : selected)
      ];
      const imageFileId =
        target.image && selected.length ? selected[0] : reviewed?.imageFileId;
      const ids = imageFileId ? [...fileIds, imageFileId] : fileIds;
      if (!ids.length) throw new OfflineError('FILE_NOT_READY');
      const transfers = await this.prepareTransfers(
        workOrderId,
        { kind: taskId ? 'TASK' : 'WORK_ORDER', taskId },
        ids,
        clock.revision
      );
      const common = {
        ...this.identity(),
        operationId: this.options.uuid(),
        workOrderId,
        occurredAt: new Date(this.now()).toISOString()
      };
      const request: OperationRequest = taskId
        ? {
            ...common,
            type: 'ADD_TASK_IMAGES',
            taskId,
            fileTransferIds: transfers.ids
          }
        : {
            ...common,
            type: 'UPDATE_WORK_ORDER_ATTACHMENTS',
            addTransferIds: transfers.ids.slice(0, fileIds.length),
            ...(imageFileId
              ? {
                  imageChange: {
                    transferId: transfers.ids[transfers.ids.length - 1],
                    baseImageId: reviewed?.imageFileId
                      ? reviewed.baseImageId
                      : baseImageId
                  }
                }
              : {})
          };
      const operation = this.createOperation(request, clock.revision);
      await this.commit([
        ...transfers.records(),
        operation,
        this.clockChange(clock),
        ...(row ? [row.prepareDestroyPermanently()] : [])
      ]);
      return this.operation(operation);
    });
  }

  abandonAttachmentDraft(
    workOrderId: number,
    expectedRevision: number,
    taskId?: number
  ): Promise<void> {
    return this.abandonDraftRow(
      attachmentDraftId(workOrderId, taskId),
      expectedRevision
    );
  }

  private async applyFileReceipt(
    row: Model,
    operation: LocalOperation,
    receipt: OperationReceipt
  ): Promise<void> {
    const request = operation.request;
    if (receipt.task || receipt.commentId != null)
      throw new OfflineError('INVALID_RECEIPT');
    if (
      request.type === 'UPLOAD_FILE' &&
      receipt.status === 'APPLIED' &&
      (!Number.isSafeInteger(receipt.fileId) || receipt.fileId! <= 0)
    )
      throw new OfflineError('INVALID_RECEIPT');
    const records: Model[] = [];
    if (request.type === 'UPLOAD_FILE' && receipt.status === 'APPLIED') {
      const fileRow = await this.transferFileRow(operation.id);
      if (fileRow) {
        const file = json<LocalFile>(fileRow);
        records.push(
          this.change(fileRow, {
            payload: JSON.stringify({ ...file, serverFileId: receipt.fileId }),
            server_file_id: receipt.fileId!
          })
        );
      }
    } else if (receipt.status === 'APPLIED') {
      // Preserve the copy until the following complete snapshot acknowledges
      // the relation, even if that refresh is too large or the response is lost.
      for (const id of transferIds(request)) {
        const fileRow = await this.transferFileRow(id);
        if (!fileRow) continue;
        const file = json<LocalFile>(fileRow);
        records.push(
          this.change(fileRow, {
            payload: JSON.stringify({
              ...file,
              workOrderIds: [
                ...new Set([...file.workOrderIds, request.workOrderId])
              ]
            })
          })
        );
      }
    }
    const workOrder = await this.find(WORK_ORDERS, String(request.workOrderId));
    if (
      workOrder &&
      (receipt.code === 'ACCESS_REVOKED' ||
        receipt.visibility === 'WORK_ORDER_UNAVAILABLE')
    )
      records.push(
        this.change(workOrder, {
          available: false,
          unavailable_reason: 'ACCESS_REVOKED',
          availability_revision:
            Number(raw(workOrder, 'availability_revision')) + 1
        })
      );
    if (
      'taskId' in request &&
      request.taskId != null &&
      (receipt.code === 'TARGET_NOT_FOUND' ||
        receipt.visibility === 'TARGET_UNAVAILABLE')
    ) {
      const task = await this.find(TASKS, String(request.taskId));
      if (task)
        records.push(
          this.change(task, {
            available: false,
            unavailable_reason: 'TARGET_NOT_FOUND'
          })
        );
    }
    records.push(
      this.change(row, {
        status: receipt.status,
        receipt: JSON.stringify(receipt),
        updated_at: this.now()
      })
    );
    await this.commit(records);
  }

  private async retainedFileIds(): Promise<Set<string>> {
    const retained = new Set<string>();
    for (const row of await this.collection(DRAFTS).query().fetch()) {
      const draft = json<CommentDraft | AttachmentDraft>(row);
      (draft.fileIds || []).forEach((id) => retained.add(id));
      if (draft.kind === 'ATTACHMENTS' && draft.imageFileId)
        retained.add(draft.imageFileId);
    }
    for (const row of await this.unresolvedRows()) {
      const operation = this.operation(row);
      for (const id of operation.request.type === 'UPLOAD_FILE'
        ? [operation.id]
        : transferIds(operation.request)) {
        const file = await this.transferFileRow(id);
        if (file) retained.add(file.id);
      }
    }
    return retained;
  }

  /** Deletion intent is durable and reference-checked in the same SQLite writer. */
  async queueUnusedFiles(explicitId?: string): Promise<LocalFile[]> {
    this.assertStorage();
    return this.database.write(async () => {
      const retained = await this.retainedFileIds();
      const records: Model[] = [],
        deleting: LocalFile[] = [];
      for (const row of await this.collection(FILES).query().fetch()) {
        const file = json<LocalFile>(row);
        const explicit = row.id === explicitId;
        if (explicit && (retained.has(row.id) || file.workOrderIds.length > 1))
          throw new OfflineError('FILE_IN_USE');
        if (
          retained.has(row.id) ||
          (file.status !== 'DELETING' && !explicit && file.workOrderIds.length)
        )
          continue;
        const next: LocalFile = {
          ...file,
          status: 'DELETING',
          workOrderIds: []
        };
        if (file.status !== 'DELETING')
          records.push(this.change(row, { payload: JSON.stringify(next) }));
        deleting.push(next);
      }
      if (records.length) await this.commit(records);
      return deleting;
    });
  }

  async acknowledgeFileDeletion(id: string): Promise<void> {
    this.assertStorage();
    await this.database.write(async () => {
      const row = await this.find(FILES, id);
      if (row && json<LocalFile>(row).status === 'DELETING')
        await this.commit([row.prepareDestroyPermanently()]);
    });
  }

  private snapshotFileIds(snapshot: OfflineSnapshot): Set<number> {
    return new Set([
      ...(snapshot.workOrder.image ? [snapshot.workOrder.image.id] : []),
      ...(snapshot.workOrder.files || []).map((file) => file.id),
      ...snapshot.tasks.flatMap((task) =>
        (task.images || []).map((file) => file.id)
      ),
      ...snapshot.comments.flatMap((comment) =>
        (comment.files || []).map((file) => file.id)
      )
    ]);
  }

  async getPreparedFileIds(workOrderId: number): Promise<number[]> {
    this.assertStorage();
    const row = await this.find(WORK_ORDERS, String(workOrderId));
    return row && raw(row, 'available')
      ? [...this.snapshotFileIds(json<OfflineSnapshot>(row))]
      : [];
  }

  private async snapshotFileChanges(
    snapshot: OfflineSnapshot
  ): Promise<Model[]> {
    const ids = this.snapshotFileIds(snapshot),
      records: Model[] = [];
    for (const row of await this.collection(FILES).query().fetch()) {
      const file = json<LocalFile>(row);
      if (file.status === 'DELETING') continue;
      const refs = file.workOrderIds.filter(
        (id) => id !== snapshot.workOrder.id
      );
      if (file.serverFileId && ids.has(file.serverFileId))
        refs.push(snapshot.workOrder.id);
      if (JSON.stringify(refs) !== JSON.stringify(file.workOrderIds))
        records.push(
          this.change(row, {
            payload: JSON.stringify({ ...file, workOrderIds: refs })
          })
        );
    }
    for (const row of await this.collection(OPERATIONS)
      .query(
        Q.where('work_order_id', String(snapshot.workOrder.id)),
        Q.where('status', 'APPLIED')
      )
      .fetch()) {
      const operation = this.operation(row);
      if (
        !operation.snapshotConfirmed &&
        ['ADD_TASK_IMAGES', 'UPDATE_WORK_ORDER_ATTACHMENTS'].includes(
          operation.request.type
        ) &&
        operation.receipt &&
        Date.parse(snapshot.preparedAt) >=
          Date.parse(operation.receipt.receivedAt)
      )
        records.push(this.change(row, { snapshot_confirmed: true }));
    }
    return records;
  }

  private async snapshotAssetChanges(
    snapshot: OfflineSnapshot
  ): Promise<Model[]> {
    const accessRow = await this.find(ASSETS, 'access');
    const previousAccess = accessRow ? json<AssetAccess>(accessRow) : null;
    const incoming = new Map(
      (snapshot.assets || []).map((asset) => [String(asset.id), asset])
    );
    const rows = await this.collection(ASSETS)
      .query(Q.where('id', Q.notEq('access')))
      .fetch();
    const records: Model[] = [];
    if (
      !previousAccess ||
      Date.parse(snapshot.preparedAt) >= Date.parse(previousAccess.observedAt)
    ) {
      const fields = {
        payload: JSON.stringify({
          observedAt: snapshot.preparedAt,
          canRead: snapshot.canReadAssets === true,
          canScan: snapshot.canScan === true,
          lastDeniedAt: snapshot.canReadAssets === true
            ? previousAccess?.lastDeniedAt ??
              (previousAccess?.canRead === false ? previousAccess.observedAt : undefined)
            : snapshot.preparedAt
        } satisfies AssetAccess)
      };
      records.push(
        accessRow
          ? this.change(accessRow, fields)
          : this.create(ASSETS, 'access', fields)
      );
    }
    for (const row of rows) {
      const copy = json<AssetCopy>(row),
        asset = incoming.get(row.id);
      const refs = copy.refs.filter((id) => id !== snapshot.workOrder.id);
      if (asset) refs.push(snapshot.workOrder.id);
      // A newer authoritative omission cannot be undone by an older snapshot
      // stored for another preparation. Only a fresh server projection revives it.
      const newer =
        Date.parse(snapshot.preparedAt) >= Date.parse(copy.observedAt);
      const wasReferenced = copy.refs.includes(snapshot.workOrder.id);
      const next: AssetCopy = {
        asset: asset && newer ? asset : copy.asset,
        refs,
        observedAt:
          newer && (asset || wasReferenced)
            ? snapshot.preparedAt
            : copy.observedAt,
        available: newer && (asset || wasReferenced) ? !!asset : copy.available
      };
      if (!refs.length) records.push(row.prepareDestroyPermanently());
      else records.push(this.change(row, { payload: JSON.stringify(next) }));
      incoming.delete(row.id);
    }
    for (const [id, asset] of incoming)
      records.push(
        this.create(ASSETS, id, {
          payload: JSON.stringify({
            asset,
            refs: [snapshot.workOrder.id],
            observedAt: snapshot.preparedAt,
            available: true
          } satisfies AssetCopy)
        })
      );
    return records;
  }

  async getAsset(id: number): Promise<OfflineAsset | null> {
    this.assertStorage();
    const authorization = await this.find(ASSETS, 'access');
    if (!authorization || !json<AssetAccess>(authorization).canRead)
      return null;
    const row = await this.find(ASSETS, String(id));
    if (!row) return null;
    const copy = json<AssetCopy>(row);
    if (!copy.available) return null;
    for (const ref of copy.refs) {
      const workOrder = await this.find(WORK_ORDERS, String(ref));
      if (workOrder && raw(workOrder, 'available')) return copy.asset;
    }
    return null;
  }

  async canScan(): Promise<boolean> {
    this.assertStorage();
    const authorization = await this.find(ASSETS, 'access');
    return (
      !!authorization &&
      json<AssetAccess>(authorization).canRead &&
      json<AssetAccess>(authorization).canScan &&
      (await this.collection(WORK_ORDERS)
        .query(Q.where('available', true))
        .fetchCount()) > 0
    );
  }

  async findAssetByScan(
    value: string,
    kind: 'barcode' | 'nfc'
  ): Promise<OfflineAsset | null> {
    if (!(await this.canScan())) throw new OfflineError('SCAN_FORBIDDEN');
    const matches: OfflineAsset[] = [];
    for (const row of await this.collection(ASSETS)
      .query(Q.where('id', Q.notEq('access')))
      .fetch()) {
      const copy = json<AssetCopy>(row);
      if (copy.asset[kind === 'barcode' ? 'barCode' : 'nfcId'] !== value)
        continue;
      const asset = await this.getAsset(Number(row.id));
      if (!asset) continue;
      for (const id of copy.refs) {
        const workOrder = await this.find(WORK_ORDERS, String(id));
        if (
          workOrder &&
          raw(workOrder, 'available') &&
          json<OfflineSnapshot>(workOrder).canScan
        ) {
          matches.push(asset);
          break;
        }
      }
    }
    if (matches.length > 1) throw new OfflineError('SCAN_AMBIGUOUS');
    return matches[0] || null;
  }

  async getPreparedAssetWorkOrders(assetId: number): Promise<WorkOrder[]> {
    if (!(await this.getAsset(assetId))) return [];
    const row = await this.find(ASSETS, String(assetId));
    const workOrders: WorkOrder[] = [];
    for (const id of json<AssetCopy>(row!).refs) {
      const workOrder = await this.find(WORK_ORDERS, String(id));
      if (workOrder && raw(workOrder, 'available'))
        workOrders.push(json<OfflineSnapshot>(workOrder).workOrder);
    }
    return workOrders;
  }

  observeAsset(id: number) {
    return this.changes().pipe(switchMap(() => this.getAsset(id)));
  }
  observeAttachmentDraft(workOrderId: number, taskId?: number) {
    return this.changes().pipe(
      switchMap(() => this.getAttachmentDraft(workOrderId, taskId))
    );
  }
  observeFiles(ids: string[]) {
    return this.changes().pipe(switchMap(() => this.getFiles(ids)));
  }
  observeServerFile(workOrderId: number, serverFileId: number) {
    return this.changes().pipe(
      switchMap(() => this.getServerFile(workOrderId, serverFileId))
    );
  }

  observeServerFiles(workOrderId: number, serverFileIds: number[]) {
    return this.changes().pipe(
      switchMap(() =>
        Promise.all(
          serverFileIds.map((id) => this.getServerFile(workOrderId, id))
        )
      )
    );
  }

  private changes() {
    return combineLatest([
      this.collection(FILES)
        .query()
        .observeWithColumns(['payload', 'server_file_id']),
      this.collection(ASSETS).query().observeWithColumns(['payload']),
      this.collection(WORK_ORDERS)
        .query()
        .observeWithColumns([
          'payload',
          'available',
          'unavailable_reason',
          'prepared_at'
        ]),
      this.collection(TASKS)
        .query()
        .observeWithColumns(['payload', 'available', 'unavailable_reason']),
      this.collection(DRAFTS)
        .query()
        .observeWithColumns(['payload', 'revision']),
      this.collection(OPERATIONS)
        .query()
        .observeWithColumns([
          'request',
          'status',
          'attempt_count',
          'receipt',
          'server_comment_id',
          'snapshot_confirmed'
        ])
    ]);
  }
  observeWorkOrder(workOrderId: number) {
    return this.changes().pipe(
      switchMap(() => this.getWorkOrderProjection(workOrderId))
    );
  }
  observeTask(taskId: number, field: TaskField = 'value') {
    return this.changes().pipe(switchMap(() => this.getTask(taskId, field)));
  }
  observePendingWork(workOrderId?: number) {
    return this.changes().pipe(
      switchMap(() => this.getPendingWork(workOrderId))
    );
  }
}
