import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { Alert, AppState, Modal, Platform, StyleSheet, View } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import * as Notifications from 'expo-notifications';
import { useTranslation } from 'react-i18next';
import useAuth from '../hooks/useAuth';
import { getApiUrl } from '../config';
import { getCredentials } from '../utils/credentialStore';
import { refreshAccessToken } from '../utils/api';
import { useDispatch } from '../store';
import { removePreparedTasks } from '../slices/task';
import { removePreparedLabors } from '../slices/labor';
import { removePreparedComments } from '../slices/comment';
import { removePreparedWorkOrders } from '../slices/workOrder';
import { navigationRef } from '../navigation/RootNavigation';
import { setPreparedRuntime } from './runtime';
import {
  registerOfflineLifecycle,
  sessionGeneration,
  sessionChangeInProgress
} from './sessionBridge';
import {
  authorizeLocalAccess,
  getOnlineIdentity,
  installationId,
  restoreLocalAuthorization,
  localAuthorizationExpiresAt,
  revokeLocalAccess,
  serverContextKey
} from './accessPolicy';
import type { IFile } from '../models/file';
import type { OfflineFileStore } from './OfflineFileStore';
import { closeOfflineDocument } from './documentViewer';
import type { OfflineRepository } from './OfflineRepository';
import type { SyncCoordinator } from './SyncCoordinator';
import type {
  CommentDraft,
  PreparedWorkOrderSummary,
  TaskDraft,
  TaskField,
  FileTarget,
  TimerDraft,
  ManualTimeDraft,
  ManualTimeInput,
  LocalOperation,
  ObservedServerTimer,
  StatusDraft,
  StatusInput,
  PreparationRequest,
  PreparationSource,
  OfflineEligibility,
  WorkOrderCreationOptions,
  WorkOrderCreationInput
} from './types';
import { OFFLINE_LIMITS, OfflineError } from './types';
import { offlineErrorKey } from './errors';
import { PermissionEntity } from '../models/role';
import { canVerifyDeviceOwner, verifyDeviceOwner } from './deviceOwner';
import { OfflineLockScreen } from './OfflineLockScreen';
import { readOfflinePreference, writeOfflinePreference } from './preference';

type AccessGate = 'checking' | 'locked' | 'unlocked' | 'open' | 'denied';
type ServerConnectionIssue = 'server' | 'session' | null;
type CreationOptionsStatus =
  | 'missing'
  | 'downloading'
  | 'ready'
  | 'failed'
  | 'refresh_failed';
const workOrderEditors = new Set([
  'Tasks',
  'EditWorkOrder',
  'CompleteWorkOrder',
  'AddAdditionalTime',
  'EditAdditionalTime'
]);
type LockIssue =
  | 'none'
  | 'cancelled'
  | 'failed'
  | 'unavailable'
  | 'authorization'
  | 'denied'
  | 'session'
  | 'server'
  | 'preference'
  | 'storage';

function waitForActiveApp(): Promise<boolean> {
  if (AppState.currentState === 'active') return Promise.resolve(true);
  return new Promise((resolve) => {
    let finished = false;
    const finish = (active: boolean) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      subscription.remove();
      resolve(active);
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'inactive') finish(state === 'active');
    });
    const timeout = setTimeout(() => finish(false), 10_000);
  });
}

interface OfflineContextValue {
  saveStatusDraft(
    workOrderId: number,
    input: StatusInput,
    expectedRevision?: number | null
  ): Promise<StatusDraft>;
  submitStatusDraft(
    workOrderId: number,
    revision: number | null,
    input?: StatusInput,
    removeAfterSync?: boolean
  ): Promise<LocalOperation>;
  abandonStatusDraft(workOrderId: number, revision: number): Promise<void>;
  reviewStatusOperation(
    operationId: string,
    expectedDraftRevision: number | null,
    expectedServerRevision: number,
    expectedActiveTimerRuns?: { laborId: number; timerRunId: string }[]
  ): Promise<StatusDraft>;
  startTimer(workOrderId: number): Promise<TimerDraft>;
  stopTimer(
    workOrderId: number,
    expectedRevision?: number,
    expectedServerTimer?: ObservedServerTimer
  ): Promise<LocalOperation>;
  commitManualTime(
    id: number,
    input: ManualTimeInput,
    revision: number | null
  ): Promise<unknown>;
  abandonManualTimeDraft(workOrderId: number, revision: number): Promise<void>;
  reviewTimeOperation(
    operationId: string,
    expectedLaborVersion: number | null,
    preserveStatus?: boolean,
    expectedTimerStatusRevision?: number
  ): Promise<TimerDraft | ManualTimeDraft>;
  saveTimerReview(
    workOrderId: number,
    input: { startedAt: string; endedAt: string },
    revision: number
  ): Promise<TimerDraft>;
  submitReviewedTimer(
    workOrderId: number,
    revision: number
  ): Promise<LocalOperation>;
  abandonTimeDraft(workOrderId: number, revision: number): Promise<void>;
  retryFileImport(id: string): Promise<void>;
  removeDraftFile(
    workOrderId: number,
    target: FileTarget,
    id: string,
    revision: number
  ): Promise<void>;
  commitAttachments(
    id: number,
    target: FileTarget,
    files: IFile[],
    baseImageId: number | null,
    revision: number | null
  ): Promise<void>;
  abandonAttachmentDraft(
    workOrderId: number,
    revision: number,
    taskId?: number
  ): Promise<void>;
  abandonOperation(operationId: string): Promise<void>;
  abandonDeletedCreationDraft(workOrderId: number, id: string, revision: number): Promise<void>;
  restoreFileOperation(
    operationId: string,
    expectedDraftRevision: number | null,
    expectedImageId?: number | null
  ): Promise<void>;
  downloadFile(workOrderId: number, fileId: number): Promise<void>;
  openFile(localId: string): Promise<void>;
  removeLocalCopy(localId: string): Promise<void>;
  removeServerAttachment(
    workOrderId: number,
    fileId: number,
    image: boolean
  ): Promise<{ localUpdateError?: unknown }>;
  beginWorkOrderCreation(): Promise<WorkOrderCreationOptions>;
  endWorkOrderCreation(): void;
  creationOptionsStatus: CreationOptionsStatus | null;
  commitWorkOrderCreation(
    input: WorkOrderCreationInput,
    previousId?: string,
    incomplete?: boolean
  ): Promise<string>;
  enabled: boolean;
  preferenceEnabled: boolean;
  eligibilityDenied: boolean;
  preferenceChanging: boolean;
  setPreference(enabled: boolean): Promise<void>;
  initialized: boolean;
  lockVisible: boolean;
  readable: boolean;
  writable: boolean;
  networkAvailable: boolean;
  serverConnectionIssue: ServerConnectionIssue;
  retryConnection(): Promise<void>;
  syncing: boolean;
  error: string | null;
  errorSequence: number;
  syncSuccessSequence: number;
  repository: OfflineRepository | null;
  prepared: PreparedWorkOrderSummary[];
  preparations: PreparationRequest[];
  sync(): Promise<void>;
  prepareMany(ids: number[]): Promise<void>;
  prepareOnOpen(id: number): boolean;
  removeCleanPreparation(id: number): Promise<void>;
  refresh(id: number): Promise<void>;
  removePreparation(id: number): Promise<void>;
  commitTaskField(
    id: number,
    taskId: number,
    field: TaskField,
    value: string,
    version: number
  ): Promise<void>;
  publishComment(
    workOrderId: number,
    content: string,
    files: IFile[],
    revision: number | null
  ): Promise<void>;
  changeComment(workOrderId: number, commentId: number,
    baseCommentUpdatedAt: string, content?: string): Promise<void>;
  editQueuedComment(operationId: string, content: string): Promise<void>;
  resolveCommentMutation(operationId: string, serverUpdatedAt: string | null,
    keepLocal: boolean): Promise<void>;
  abandonCommentDraft(workOrderId: number, revision: number): Promise<void>;
  settleTaskField(
    id: number,
    taskId: number,
    field: TaskField,
    operationId: string,
    value: string,
    version: number,
    keepLocal: boolean
  ): Promise<void>;
  reportError(error: unknown): void;
}
const noop = async () => {};
const OfflineContext = createContext<OfflineContextValue>({
  saveStatusDraft: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  submitStatusDraft: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  abandonStatusDraft: noop,
  reviewStatusOperation: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  startTimer: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  stopTimer: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  commitManualTime: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  abandonManualTimeDraft: noop,
  reviewTimeOperation: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  saveTimerReview: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  submitReviewedTimer: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  abandonTimeDraft: noop,
  beginWorkOrderCreation: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  endWorkOrderCreation: () => {},
  creationOptionsStatus: null,
  commitWorkOrderCreation: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  enabled: false,
  preferenceEnabled: false,
  eligibilityDenied: false,
  preferenceChanging: false,
  setPreference: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  initialized: true,
  lockVisible: false,
  readable: false,
  writable: false,
  networkAvailable: true,
  serverConnectionIssue: null,
  retryConnection: noop,
  syncing: false,
  error: null,
  errorSequence: 0,
  syncSuccessSequence: 0,
  repository: null,
  prepared: [],
  preparations: [],
  retryFileImport: noop,
  removeDraftFile: noop,
  commitAttachments: noop,
  abandonAttachmentDraft: noop,
  abandonOperation: noop,
  abandonDeletedCreationDraft: noop,
  restoreFileOperation: noop,
  downloadFile: noop,
  openFile: noop,
  removeLocalCopy: noop,
  removeServerAttachment: async () => {
    throw new OfflineError('OFFLINE_DISABLED');
  },
  sync: noop,
  prepareMany: noop,
  prepareOnOpen: () => false,
  removeCleanPreparation: noop,
  refresh: noop,
  removePreparation: noop,
  commitTaskField: noop,
  publishComment: noop,
  changeComment: noop,
  editQueuedComment: noop,
  resolveCommentMutation: noop,
  abandonCommentDraft: noop,
  settleTaskField: noop,
  reportError: () => {}
});
export const useOffline = () => useContext(OfflineContext);

export function OfflineProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const authRef = useRef(auth);
  authRef.current = auth;
  const dispatch = useDispatch();
  const { t } = useTranslation();
  const authGeneration = sessionGeneration();
  const supported = Platform.OS !== 'web';
  const [initialized, setInitialized] = useState(!supported);
  const [preferenceOn, setPreferenceOn] = useState(false);
  const [preferenceOwner, setPreferenceOwner] = useState<string | null>(null);
  const [preferenceChanging, setPreferenceChanging] = useState(false);
  const [repository, setRepository] = useState<OfflineRepository | null>(null);
  const [creationOptions, setCreationOptions] = useState<{
    owner: OfflineRepository;
    status: CreationOptionsStatus;
  } | null>(null);
  const [prepared, setPrepared] = useState<PreparedWorkOrderSummary[]>([]);
  const [preparations, setPreparations] = useState<PreparationRequest[]>([]);
  const [readable, setReadable] = useState(false);
  const [networkAvailable, setNetworkAvailable] = useState(false);
  const [serverIssue, setServerIssue] = useState<ServerConnectionIssue>(null);
  const [transportAvailable, setTransportAvailable] = useState(false);
  const serverIssueRef = useRef(serverIssue);
  serverIssueRef.current = serverIssue;
  const [syncing, setSyncing] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const [errorSequence, setErrorSequence] = useState(0);
  const [syncSuccessSequence, setSyncSuccessSequence] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [gate, setGate] = useState<AccessGate>(
    supported ? 'checking' : 'open'
  );
  const [gateOwner, setGateOwner] = useState<string | null>(null);
  const [lockIssue, setLockIssue] = useState<LockIssue>('none');
  const [unlocking, setUnlocking] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [setupRetry, setSetupRetry] = useState(0);
  const coordinator = useRef<SyncCoordinator | null>(null);
  const fileStore = useRef<OfflineFileStore | null>(null);
  const network = useRef(false);
  const foreground = useRef(AppState.currentState === 'active');
  const accessGate = useRef<AccessGate>(supported ? 'checking' : 'open');
  const localChoice = useRef(false);
  const requestEligibleSync = useRef<(reason: string) => Promise<void>>(noop);
  const openCreation = useRef<OfflineContextValue['beginWorkOrderCreation']>(
    async () => {
      throw new OfflineError('OFFLINE_DISABLED');
    }
  );
  const closeCreation = useRef<() => void>(() => {});
  const enqueuePreparations =
    useRef<(ids: number[], source: PreparationSource) => Promise<void>>(noop);
  const resumeNotification = useRef<() => void>(() => {});
  const changingChoice = useRef(false);
  const changePreference = useRef<(value: boolean) => Promise<void>>(
    async () => {
      throw new OfflineError('OFFLINE_DISABLED');
    }
  );
  const protectedWork = useRef(false);
  const gateEpoch = useRef(0);
  const unlockingNow = useRef(false);
  const renewingNow = useRef(false);
  const stopPreparedObservation = useRef<() => void>(noop);
  const startPreparedObservation = useRef<() => void>(noop);
  const requestUnlock = useRef<() => Promise<void>>(noop);
  const requestRenewal = useRef<() => Promise<void>>(noop);
  const canWrite = useRef(false);
  const writes = useRef(new Set<Promise<unknown>>());
  const writeLane = useRef<Promise<unknown>>(Promise.resolve());
  const failedWrites = useRef(new Set<string>());
  const preparedIds = useRef(new Set<number>());
  const sequence = useRef(0);
  const checkAccess = useRef<() => Promise<boolean>>(async () => false);
  const revokeAccess = useRef<() => Promise<void>>(noop);
  const ownerKey = `${authGeneration}:${auth.user?.companyId ?? ''}:${auth.user?.id ?? ''}`;
  const gateForOwner = gateOwner === ownerKey ? gate : 'checking';
  const eligibilityDenied = gateForOwner === 'denied';
  const preferenceEnabled =
    supported && preferenceOwner === ownerKey && preferenceOn;
  const enabled = preferenceEnabled && !eligibilityDenied;
  const canStartOfflineAction = () =>
    accessGate.current === 'unlocked' &&
    foreground.current &&
    !sessionChangeInProgress();
  const canUseOfflineFeature = () =>
    canStartOfflineAction() && localChoice.current && !changingChoice.current;
  const changeGate = (next: AccessGate) => {
    accessGate.current = next;
    setGate(next);
  };
  const lockAccess = (issue: LockIssue = 'none') => {
    gateEpoch.current += 1;
    stopPreparedObservation.current();
    stopPreparedObservation.current = noop;
    const denied = issue === 'denied' || accessGate.current === 'denied';
    if (denied) changeGate('denied');
    else if (protectedWork.current || accessGate.current === 'checking')
      changeGate('locked');
    else changeGate('open');
    setReadable(false);
    setLockIssue(denied ? 'denied' : issue);
    void closeOfflineDocument().catch(() => undefined);
  };
  const denyOfflineAccess = async () => {
    canWrite.current = false;
    if (accessGate.current !== 'denied') {
      lockAccess('denied');
      coordinator.current?.cancelTransfers();
      if (localChoice.current && !changingChoice.current) {
        setError(t('offline_preference_denied'));
        setErrorSequence((previous) => previous + 1);
      }
    }
    await revokeAccess.current();
  };
  const reportError = (failure: unknown) => {
    const code = (failure as { code?: string })?.code || '';
    if (code === 'SYNC_PAUSED' || authGeneration !== sessionGeneration()) return;
    if (
      (!localChoice.current || changingChoice.current) &&
      ['OFFLINE_DISABLED', 'CONTEXT_CHANGED', 'NETWORK_UNAVAILABLE'].includes(code)
    ) return;
    if (code === 'OFFLINE_NOT_AUTHORIZED') {
      void denyOfflineAccess().catch(() => undefined);
      return;
    }
    if (code === 'OFFLINE_CONTEXT_MISMATCH') {
      canWrite.current = false;
      setReadable(false);
      void revokeAccess.current();
      lockAccess('authorization');
    }
    setError(String(t(offlineErrorKey(failure))));
    setErrorSequence((previous) => previous + 1);
  };

  useEffect(
    () =>
      NetInfo.addEventListener((state) => {
        const usable =
          state.isConnected === true && state.isInternetReachable !== false;
        const wasConnected = network.current;
        network.current = state.isConnected === true;
        if (wasConnected && !network.current && localChoice.current)
          setServerIssue('server');
        setNetworkAvailable(usable);
        setTransportAvailable(network.current);
        if (network.current && localChoice.current && foreground.current) {
          resumeNotification.current();
          if (accessGate.current === 'denied') {
            if (!wasConnected) void requestRenewal.current();
          } else void requestEligibleSync.current('network').catch(reportError);
        }
      }),
    []
  );

  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      foreground.current = state === 'active';
      if (state !== 'active') {
        coordinator.current?.cancelTransfers();
        return;
      }
      resumeNotification.current();
      if (accessGate.current === 'denied') {
        if (localChoice.current && network.current) void requestRenewal.current();
        return;
      }
      if (accessGate.current === 'locked') {
        if (localChoice.current && protectedWork.current)
          void requestUnlock.current();
        return;
      }
      if (accessGate.current === 'open')
        void requestEligibleSync.current('foreground').catch(reportError);
      else if (accessGate.current === 'unlocked')
        void checkAccess
          .current()
          .then((allowed) => {
            if (allowed && canUseOfflineFeature())
              void requestEligibleSync.current('foreground').catch(reportError);
          })
          .catch(reportError);
    });
    return () => listener.remove();
  }, []);

  useEffect(() => {
    const currentSequence = ++sequence.current;
    let active = true;
    let unregister = () => {};
    let stopPreparationEvents = () => {};
    let preparingFirst = false;
    let firstUnlockCancelled = false;
    let passRunning = false;
    let setupComplete = false;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    gateEpoch.current += 1;
    protectedWork.current = false;
    localChoice.current = false;
    requestEligibleSync.current = noop;
    openCreation.current = async () => {
      throw new OfflineError('OFFLINE_DISABLED');
    };
    closeCreation.current = () => {};
    enqueuePreparations.current = noop;
    resumeNotification.current = () => {};
    changingChoice.current = false;
    changePreference.current = async () => {
      throw new OfflineError('OFFLINE_DISABLED');
    };
    unlockingNow.current = false;
    renewingNow.current = false;
    requestUnlock.current = noop;
    requestRenewal.current = noop;
    stopPreparedObservation.current();
    stopPreparedObservation.current = noop;
    startPreparedObservation.current = noop;
    changeGate(supported ? 'checking' : 'open');
    setGateOwner(ownerKey);
    setPreferenceOn(false);
    setPreferenceOwner(null);
    setPreferenceChanging(false);
    setServerIssue(null);
    setLockIssue('none');
    setUnlocking(false);
    setRenewing(false);
    setPreparedRuntime(null);
    setRepository(null);
    setCreationOptions(null);
    setPrepared([]);
    setPreparations([]);
    setReadable(false);
    setSyncing(false);
    canWrite.current = false;
    preparedIds.current = new Set();
    coordinator.current?.suspend();
    fileStore.current = null;
    void closeOfflineDocument().catch(() => undefined);
    coordinator.current = null;
    setError(null);
    setTransitioning(false);
    if (!supported || !auth.isAuthenticated || !auth.user) {
      setInitialized(true);
      return;
    }
    setInitialized(false);
    const setup = async () => {
      const serverUrl = await getApiUrl();
      const context = {
        serverUrl,
        companyId: auth.user.companyId,
        userId: auth.user.id
      };
      const key = serverContextKey(context);
      const generation = sessionGeneration();
      const contextIsCurrent = () =>
        active &&
        currentSequence === sequence.current &&
        generation === sessionGeneration();
      const isCurrent = () => contextIsCurrent() && !sessionChangeInProgress();
      const selected = await readOfflinePreference(context).catch(() => {
        throw new OfflineError('OFFLINE_PREFERENCE_READ_FAILED');
      });
      if (!isCurrent()) return;
      localChoice.current = selected;
      setPreferenceOn(selected);
      setPreferenceOwner(ownerKey);
      revokeAccess.current = () => revokeLocalAccess(context);
      const scheduleExpiry = async () => {
        if (expiryTimer) clearTimeout(expiryTimer);
        const expires = await localAuthorizationExpiresAt(context);
        if (expires && isCurrent())
          expiryTimer = setTimeout(() => {
            if (!isCurrent() || accessGate.current === 'denied') return;
            if (Date.now() < expires) {
              void scheduleExpiry().catch(reportError);
              return;
            }
            setReadable(false);
            canWrite.current = false;
            setError(t('offline_expired'));
            if (protectedWork.current) lockAccess('authorization');
            else void closeOfflineDocument().catch(() => undefined);
          }, Math.min(0x7fffffff, Math.max(0, expires - Date.now())));
      };
      checkAccess.current = async () => {
        // A context change drains already accepted local writes before changing its generation.
        const canCheck = () =>
          contextIsCurrent() && accessGate.current !== 'denied';
        if (!canCheck()) return false;
        const grant = await restoreLocalAuthorization(serverUrl).catch(
          () => null
        );
        if (!canCheck()) return false;
        const allowed = !!grant && serverContextKey(grant.context) === key;
        setReadable(allowed);
        canWrite.current = allowed;
        if (!allowed && protectedWork.current) lockAccess('authorization');
        else if (!allowed) void closeOfflineDocument().catch(() => undefined);
        return allowed;
      };
      const snapshot =
        (await authRef.current.getServerSession()) ||
        (await getOnlineIdentity(serverUrl));
      if (!snapshot || serverContextKey(snapshot.context) !== key) {
        if (isCurrent()) changeGate('open');
        return;
      }
      const [
        { openOfflineDatabase },
        { OfflineRepository: Repository },
        { OfflineApi: Api, OfflineApiError },
        { SyncCoordinator: Coordinator }
      ] = await Promise.all([
        import('./database'),
        import('./OfflineRepository'),
        import('./OfflineApi'),
        import('./SyncCoordinator')
      ]);
      const database = await openOfflineDatabase(key);
      if (!isCurrent()) return;
      const repo = new Repository(database, key, { uuid: Crypto.randomUUID });
      const { OfflineFileStore: FileStore } = await import(
        './OfflineFileStore'
      );
      const files = new FileStore(repo, contextIsCurrent, async () => {
        if (!isCurrent() || !canStartOfflineAction()) return false;
        const allowed = await checkAccess.current();
        return allowed && isCurrent() && canStartOfflineAction();
      });
      fileStore.current = files;
      let lastRefresh = 0;
      let serverSnapshot = snapshot;
      const checkServerSession = async () => {
        try {
          const current = await authRef.current.resumeServerSession();
          if (!isCurrent() || serverContextKey(current.context) !== key)
            throw new OfflineError('CONTEXT_CHANGED');
          serverSnapshot = current;
          setServerIssue(null);
          return current;
        } catch (failure) {
          if (!isCurrent() || (failure as { code?: string }).code === 'CONTEXT_CHANGED')
            throw new OfflineError('CONTEXT_CHANGED');
          const status = (failure as { status?: number }).status;
          if (status === 401 || status === 403) {
            setServerIssue('session');
            throw new OfflineApiError(401, 'AUTHENTICATION_REQUIRED');
          }
          if ((failure as { code?: string }).code === 'OFFLINE_CONTEXT_MISMATCH')
            throw failure;
          setServerIssue('server');
          throw new OfflineApiError(0, 'NETWORK_UNAVAILABLE');
        }
      };
      const client = new Api({
        ...context,
        deviceId: await installationId(),
        isCurrent,
        getToken: async () => {
          if (!isCurrent()) return null;
          let credentials = await getCredentials(serverUrl);
          if (
            !credentials ||
            credentials.companyId !== context.companyId ||
            credentials.userId !== context.userId
          )
            return null;
          // Refresh can fail offline; it never removes local work or changes this identity.
          if (
            credentials.refreshToken &&
            network.current &&
            Date.now() - lastRefresh > 60_000
          ) {
            lastRefresh = Date.now();
            await refreshAccessToken(serverUrl);
            if (!isCurrent()) return null;
            credentials = await getCredentials(serverUrl);
          }
          return credentials?.accessToken || null;
        }
      });
      const valid = await restoreLocalAuthorization(serverUrl);
      const localAllowed = !!valid && serverContextKey(valid.context) === key;
      setReadable(false);
      canWrite.current = localAllowed;
      await scheduleExpiry();
      const canPrepareCopy = () =>
        !workOrderEditors.has(navigationRef.getCurrentRoute()?.name || '');
      const applyEligibility = async (eligibility: OfflineEligibility) => {
        if (!isCurrent()) return;
        if (
          eligibility.companyId !== context.companyId ||
          eligibility.userId !== context.userId
        )
          throw new OfflineError('OFFLINE_CONTEXT_MISMATCH');
        if (eligibility.enabled && eligibility.eligible) {
          await authorizeLocalAccess(context, eligibility, serverSnapshot);
          if (!isCurrent() || accessGate.current === 'denied') return;
          setServerIssue(null);
          setReadable(true);
          canWrite.current = true;
          setLockIssue('none');
          await scheduleExpiry();
        } else {
          await denyOfflineAccess();
        }
      };
      const reportSyncError = (failure: unknown) => {
        if (!isCurrent() || !localChoice.current || changingChoice.current) return;
        if (failure instanceof OfflineApiError) {
          if (failure.status === 401) {
            setServerIssue('session');
            return;
          }
          if (failure.code === 'NETWORK_UNAVAILABLE' || [502, 503, 504].includes(failure.status)) {
            setServerIssue('server');
            return;
          }
        }
        reportError(failure);
      };
      const boundWorkOrderIds = new Map<number, number>();
      const sync = new Coordinator(
        repo,
        client,
        {
          enabled: () => supported,
          online: () => network.current && canUseOfflineFeature(),
          sessionIsCurrent: isCurrent,
          ensureServerSession: async () => {
            if (authRef.current.localSession || serverIssueRef.current)
              await checkServerSession();
          },
          canPrepare: canPrepareCopy,
          canBindCreation: () => {
            const route = navigationRef.getCurrentRoute()?.name;
            return (
              canPrepareCopy() &&
              route !== 'AddWorkOrder' &&
              !writes.current.size
            );
          },
          canRemoveCopy: (id) => {
            const route = navigationRef.getCurrentRoute();
            const routeId = (route?.params as { id?: number })?.id;
            return (
              canUseOfflineFeature() &&
              canPrepareCopy() &&
              !writes.current.size &&
              (route?.name !== 'WODetails' ||
                (routeId !== id &&
                  (routeId == null || boundWorkOrderIds.get(routeId) !== id)))
            );
          },
          onPreparationQueueChanged: (requests) => {
            if (isCurrent()) setPreparations(requests);
          },
          onEligibility: applyEligibility,
          onStateChanged: (state) => {
            if (!isCurrent()) return;
            const finished = passRunning && state.status !== 'syncing';
            passRunning = state.status === 'syncing';
            setSyncing(passRunning);
            if (
              state.status === 'idle' &&
              state.workSynchronized &&
              canUseOfflineFeature()
            )
              setSyncSuccessSequence((current) => current + 1);
            if (finished && !preparedIds.current.size && !preparingFirst)
              void reconsiderProtection().catch(reportError);
          },
          onError: reportSyncError
        },
        undefined,
        files
      );
      coordinator.current = sync;
      const hasProtectedWork = async (items: PreparedWorkOrderSummary[]) =>
        items.length > 0 ||
        (await repo.hasUnresolved()) ||
        (await repo.getPendingWork()).length > 0 ||
        (await repo.getPendingReleases()).length > 0 ||
        (await repo.allFiles()).length > 0;
      let preparedRevision = 0;
      let creatingWorkOrder = false;
      const reconsiderProtection = async () => {
        if (!isCurrent() || preparingFirst || passRunning) return;
        const revision = preparedRevision;
        const items = await repo.getPreparedWorkOrderSummaries();
        const needed = await hasProtectedWork(items);
        if (
          !isCurrent() ||
          coordinator.current !== sync ||
          revision !== preparedRevision ||
          preparingFirst ||
          passRunning
        )
          return;
        protectedWork.current = needed;
        if (!needed && !creatingWorkOrder && accessGate.current !== 'denied') {
          changeGate('open');
          setReadable(false);
          setLockIssue('none');
          if (foreground.current) startPreparedObservation.current();
        }
      };
      const canQueue = () =>
        setupComplete &&
        isCurrent() &&
        localChoice.current &&
        !changingChoice.current &&
        foreground.current &&
        (accessGate.current === 'open' || accessGate.current === 'unlocked');
      const updateQueue = async (
        ids: number[],
        source: PreparationSource,
        notificationId?: number
      ) => {
        if (!canQueue()) return;
        const { requests, added } = await repo.queuePreparations(
          ids,
          source,
          canQueue,
          notificationId
        );
        if (!canQueue()) return;
        setPreparations(requests);
        if (added)
          void requestEligibleSync.current(source).catch((error) => {
            if (isCurrent()) reportError(error);
          });
      };
      enqueuePreparations.current = updateQueue;
      let lastCreationOptions = 0;
      let refreshingCreationOptions = false;
      let creationOptionsStatus: CreationOptionsStatus = 'missing';
      const publishCreationOptions = (status: CreationOptionsStatus) => {
        if (!isCurrent() || coordinator.current !== sync) return;
        creationOptionsStatus = status;
        setCreationOptions({ owner: repo, status });
      };
      const refreshCreationOptions = async (
        ready: () => boolean,
        retry: boolean
      ) => {
        const allowed = () =>
          ready() &&
          authRef.current.hasCreatePermission(PermissionEntity.WORK_ORDERS);
        const previous = creationOptionsStatus;
        const hasCopy = previous === 'ready' || previous === 'refresh_failed';
        if (
          !allowed() ||
          refreshingCreationOptions ||
          (!retry && Date.now() - lastCreationOptions < 5 * 60_000)
        )
          return;
        refreshingCreationOptions = true;
        try {
          const saved = await sync.refreshWorkOrderCreationOptions(allowed, () => {
            lastCreationOptions = Date.now();
            if (!hasCopy) publishCreationOptions('downloading');
          });
          if (saved) publishCreationOptions('ready');
          else {
            lastCreationOptions = 0;
            publishCreationOptions(previous);
          }
        } catch (failure) {
          if (
            allowed() &&
            failure instanceof OfflineApiError &&
            failure.code === 'OFFLINE_NOT_AUTHORIZED'
          )
            reportError(failure);
          publishCreationOptions(hasCopy ? 'refresh_failed' : 'failed');
        } finally {
          refreshingCreationOptions = false;
        }
      };
      requestEligibleSync.current = async (reason) => {
        const ready = () =>
          canQueue() && coordinator.current === sync && network.current;
        if (!ready()) return;
        let first = false;
        let hadRelease = false;
        try {
          if (accessGate.current === 'open') {
            if (
              firstUnlockCancelled &&
              reason !== 'MANUAL' &&
              reason !== 'manual'
            )
              return;
            if (
              !canPrepareCopy() ||
              !(await repo.getPreparationRequests()).some(
                (request) => request.state !== 'FAILED'
              )
            ) {
              if (
                [
                  'start',
                  'network',
                  'foreground',
                  'connection',
                  'enabled'
                ].includes(reason)
              ) {
                try {
                  await checkServerSession();
                  if (
                    !ready() ||
                    accessGate.current !== 'open' ||
                    preparingFirst
                  )
                    return;
                  const eligibility = await sync.checkEligibilityOnly();
                  if (
                    ready() &&
                    accessGate.current === 'open' &&
                    !preparingFirst
                  ) {
                    await applyEligibility(eligibility);
                    if (eligibility.eligible && eligibility.enabled && ready())
                      void refreshCreationOptions(ready, reason === 'connection');
                  }
                } catch (failure) {
                  if (ready() && accessGate.current === 'open') reportSyncError(failure);
                }
              }
              return;
            }
            if (!ready() || accessGate.current !== 'open' || preparingFirst)
              return;
            if (authRef.current.localSession || serverIssueRef.current)
              await checkServerSession();
            if (!ready() || accessGate.current !== 'open' || preparingFirst) return;
            first = preparingFirst = true;
            const expectedEpoch = ++gateEpoch.current;
            changeGate('checking');
            const result = await verifyDeviceOwner({
              prompt: t('offline_unlock_system_prompt'),
              cancel: t('cancel'),
              fallback: t('offline_unlock_use_code')
            });
            if (result !== 'unavailable' && !(await waitForActiveApp())) return;
            if (
              !isCurrent() ||
              expectedEpoch !== gateEpoch.current ||
              !foreground.current ||
              !localChoice.current ||
              changingChoice.current
            )
              return;
            if (result !== 'verified') {
              firstUnlockCancelled = true;
              reportError(
                new OfflineError(
                  result === 'unavailable'
                    ? 'DEVICE_LOCK_REQUIRED'
                    : result === 'cancelled'
                    ? 'DEVICE_UNLOCK_CANCELLED'
                    : 'DEVICE_UNLOCK_FAILED'
                )
              );
              return;
            }
            firstUnlockCancelled = false;
            changeGate('unlocked');
          }
          if (!ready() || !canUseOfflineFeature()) return;
          hadRelease = (await repo.getPendingReleases()).length > 0;
          // The catalogue has its own eligibility check on the server. A failed
          // snapshot or pending mutation must not prevent it from being downloaded.
          await sync.trigger(reason).catch(() => undefined);
          if (
            ready() &&
            canUseOfflineFeature() &&
            !authRef.current.localSession &&
            !serverIssueRef.current &&
            (await checkAccess.current())
          )
            void refreshCreationOptions(ready, reason === 'connection');
        } finally {
          if (first) preparingFirst = false;
          if (
            (first ||
              hadRelease ||
              (protectedWork.current && !preparedIds.current.size)) &&
            isCurrent() &&
            coordinator.current === sync
          )
            await reconsiderProtection();
        }
      };
      setRepository(repo);
      let recovered = false;
      const recoverFiles = async () => {
        if (recovered) return;
        await files.recover();
        recovered = true;
      };
      const acceptPrepared = (items: PreparedWorkOrderSummary[]) => {
        if (!isCurrent()) return;
        const revision = ++preparedRevision;
        boundWorkOrderIds.clear();
        for (const item of items) {
          if (item.creation && item.id > 0)
            boundWorkOrderIds.set(item.creation.localId, item.id);
        }
        preparedIds.current = new Set(items.map((item) => item.id));
        setPrepared(items);
        if (items.length) {
          protectedWork.current = true;
          if (accessGate.current === 'open') lockAccess();
        } else if (!preparingFirst && !passRunning)
          void hasProtectedWork(items)
            .then((needed) => {
              if (!isCurrent() || revision !== preparedRevision || preparingFirst || passRunning)
                return;
              protectedWork.current = needed;
              if (
                !needed &&
                !creatingWorkOrder &&
                !preparingFirst &&
                !passRunning &&
                accessGate.current === 'unlocked'
              )
                changeGate('open');
            })
            .catch(reportError);
        const ids = items.map((item) => item.id);
        if (localChoice.current && accessGate.current !== 'denied') {
          dispatch(removePreparedTasks(ids));
          dispatch(removePreparedLabors(ids));
          dispatch(removePreparedWorkOrders(ids));
          dispatch(removePreparedComments(ids));
        }
      };
      const observePrepared = () => {
        stopPreparedObservation.current();
        const observed = repo
          .observePreparedWorkOrderSummaries()
          .subscribe({ next: acceptPrepared, error: reportError });
        stopPreparedObservation.current = () => observed.unsubscribe();
      };
      startPreparedObservation.current = observePrepared;
      const unlock = async (forCreation = false) => {
        const startingGate = accessGate.current;
        if (
          unlockingNow.current ||
          !isCurrent() ||
          !foreground.current ||
          (startingGate !== 'locked' &&
            !(forCreation && startingGate === 'open'))
        )
          return;
        unlockingNow.current = true;
        setUnlocking(true);
        const expectedEpoch = gateEpoch.current;
        const stillWaiting = () =>
          isCurrent() &&
          gateEpoch.current === expectedEpoch &&
          accessGate.current === startingGate;
        try {
          if (!(await canVerifyDeviceOwner())) {
            if (forCreation) throw new OfflineError('DEVICE_LOCK_REQUIRED');
            if (stillWaiting()) setLockIssue('unavailable');
            return;
          }
          const before = await restoreLocalAuthorization(serverUrl).catch(
            () => null
          );
          if (!stillWaiting()) return;
          if (!before || serverContextKey(before.context) !== key) {
            if (forCreation)
              throw new OfflineError('LOCAL_AUTHORIZATION_REQUIRED');
            setLockIssue('authorization');
            return;
          }
          const result = await verifyDeviceOwner({
            prompt: t('offline_unlock_system_prompt'),
            cancel: t('cancel'),
            fallback: t('offline_unlock_use_code')
          });
          if (!stillWaiting()) return;
          if (result !== 'verified') {
            if (forCreation)
              throw new OfflineError(
                result === 'cancelled'
                  ? 'DEVICE_UNLOCK_CANCELLED'
                  : 'DEVICE_UNLOCK_FAILED'
              );
            setLockIssue(result);
            return;
          }
          if (!(await waitForActiveApp()) || !stillWaiting()) return;
          await recoverFiles();
          const items = await repo.getPreparedWorkOrderSummaries();
          const needed = await hasProtectedWork(items);
          const after = await restoreLocalAuthorization(serverUrl).catch(
            () => null
          );
          if (!stillWaiting() || !foreground.current) return;
          if (!after || serverContextKey(after.context) !== key) {
            setLockIssue('authorization');
            return;
          }
          protectedWork.current = needed;
          acceptPrepared(items);
          changeGate(needed || forCreation ? 'unlocked' : 'open');
          canWrite.current = true;
          setReadable(needed || forCreation);
          setLockIssue('none');
          observePrepared();
          resumeNotification.current();
          if (network.current)
            void requestEligibleSync.current('unlock').catch(reportError);
        } catch (failure) {
          if (forCreation) throw failure;
          if (stillWaiting()) {
            setLockIssue('storage');
            reportError(failure);
          }
        } finally {
          if (currentSequence === sequence.current) unlockingNow.current = false;
          if (isCurrent()) setUnlocking(false);
        }
      };
      openCreation.current = async () => {
        if (
          !canQueue() ||
          !authRef.current.hasCreatePermission(PermissionEntity.WORK_ORDERS)
        )
          throw new OfflineError('OFFLINE_DISABLED');
        creatingWorkOrder = true;
        try {
          if (accessGate.current === 'open') await unlock(true);
          if (
            !canQueue() ||
            !canUseOfflineFeature() ||
            !(await checkAccess.current())
          )
            throw new OfflineError('OFFLINE_DISABLED');
          const options = await repo.getWorkOrderCreationOptions();
          if (!canQueue() || !canUseOfflineFeature())
            throw new OfflineError('CONTEXT_CHANGED');
          return options;
        } catch (failure) {
          creatingWorkOrder = false;
          throw failure;
        }
      };
      closeCreation.current = () => {
        creatingWorkOrder = false;
        if (isCurrent()) void reconsiderProtection().catch(reportError);
      };
      const renew = async () => {
        const startingGate = accessGate.current;
        if (
          renewingNow.current ||
          unlockingNow.current ||
          !isCurrent() ||
          !foreground.current ||
          !localChoice.current ||
          changingChoice.current ||
          (startingGate !== 'locked' && startingGate !== 'denied')
        )
          return;
        renewingNow.current = true;
        setRenewing(true);
        const expectedEpoch = gateEpoch.current;
        const stillLocked = () =>
          isCurrent() &&
          gateEpoch.current === expectedEpoch &&
          accessGate.current === startingGate &&
          foreground.current &&
          localChoice.current &&
          !changingChoice.current &&
          coordinator.current === sync;
        let renewed = false;
        try {
          if (!network.current) {
            if (startingGate === 'locked') setLockIssue('authorization');
            return;
          }
          // A local session or stored credentials alone cannot renew a grant.
          // The eligibility response must come from this authenticated server.
          const before = await checkServerSession();
          if (!stillLocked()) return;
          const eligibility = await sync.checkEligibilityOnly();
          if (!stillLocked()) return;
          if (!network.current) {
            if (startingGate === 'locked') setLockIssue('authorization');
            return;
          }
          if (
            eligibility.companyId !== context.companyId ||
            eligibility.userId !== context.userId
          ) {
            if (startingGate === 'locked') setLockIssue('session');
            return;
          }
          if (!eligibility.enabled || !eligibility.eligible) {
            await denyOfflineAccess();
            return;
          }
          await authorizeLocalAccess(context, eligibility, before);
          if (!stillLocked()) return;
          await scheduleExpiry();
          if (!stillLocked()) return;
          setLockIssue('none');
          renewed = true;
        } catch (failure) {
          if (stillLocked()) {
            const { status, code } = failure as { status?: number; code?: string };
            if (
              status === 403 &&
              code !== 'CONTEXT_MISMATCH' &&
              code !== 'OFFLINE_CONTEXT_MISMATCH'
            )
              await denyOfflineAccess().catch(() => undefined);
            else if (startingGate === 'locked')
              setLockIssue(status === 401 || status === 403 ? 'session' : 'server');
          }
        } finally {
          if (currentSequence === sequence.current) renewingNow.current = false;
          if (isCurrent()) setRenewing(false);
        }
        if (renewed && stillLocked()) {
          setError(null);
          if (protectedWork.current) {
            changeGate('locked');
            void requestUnlock.current();
          } else {
            changeGate('open');
            observePrepared();
            void requestEligibleSync.current('renewal').catch(reportError);
          }
        }
      };
      changePreference.current = async (next) => {
        const expectedEpoch = gateEpoch.current;
        const canChange = () =>
          isCurrent() &&
          foreground.current &&
          gateEpoch.current === expectedEpoch &&
          (accessGate.current === 'open' ||
            accessGate.current === 'unlocked' ||
            accessGate.current === 'denied' ||
            (next && !localChoice.current && accessGate.current === 'locked'));
        if (!canChange()) throw new OfflineError('OFFLINE_DISABLED');
        if (changingChoice.current) throw new OfflineError('CONTEXT_BUSY');
        if (localChoice.current === next) return;
        changingChoice.current = true;
        setPreferenceChanging(true);
        try {
          let preparedToProject: number[] = [];
          const savedGrant = next
            ? await restoreLocalAuthorization(serverUrl)
            : null;
          if (
            next &&
            !network.current &&
            savedGrant &&
            serverContextKey(savedGrant.context) === key &&
            accessGate.current !== 'denied'
          ) {
            if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
            if (!(await canVerifyDeviceOwner()))
              throw new OfflineError('DEVICE_LOCK_REQUIRED');
            // Reuse only this account's unexpired grant; the server checks rights before sending.
            protectedWork.current = true;
            await scheduleExpiry();
            preparedToProject = (
              await repo.getPreparedWorkOrderSummaries()
            ).map((item) => item.id);
          } else if (next && !network.current) {
            throw new OfflineError('NETWORK_UNAVAILABLE');
          } else if (next) {
            if (!(await canVerifyDeviceOwner()))
              throw new OfflineError('DEVICE_LOCK_REQUIRED');
            if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
            const session = await authRef.current.getServerSession();
            if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
            if (!session || serverContextKey(session.context) !== key)
              throw new OfflineError('AUTHENTICATION_REQUIRED');
            const eligibility = await sync
              .checkEligibilityOnly()
              .catch(async (failure) => {
                if (
                  canChange() &&
                  failure instanceof OfflineApiError &&
                  failure.code === 'OFFLINE_NOT_AUTHORIZED'
                )
                  await denyOfflineAccess();
                throw failure;
              });
            if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
            if (!network.current) throw new OfflineError('NETWORK_UNAVAILABLE');
            if (
              eligibility.companyId !== context.companyId ||
              eligibility.userId !== context.userId
            )
              throw new OfflineError('OFFLINE_CONTEXT_MISMATCH');
            if (!eligibility.enabled || !eligibility.eligible) {
              await denyOfflineAccess();
              throw new OfflineError('OFFLINE_NOT_AUTHORIZED');
            }
            const confirmedSession = await authRef.current.getServerSession();
            if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
            if (
              !confirmedSession ||
              serverContextKey(confirmedSession.context) !== key
            )
              throw new OfflineError('AUTHENTICATION_REQUIRED');
            await authorizeLocalAccess(context, eligibility, confirmedSession);
            if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
            const grant = await restoreLocalAuthorization(serverUrl);
            if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
            if (!grant || serverContextKey(grant.context) !== key)
              throw new OfflineError('INVALID_AUTHORIZATION');
            await scheduleExpiry();
            if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
            preparedToProject = (
              await repo.getPreparedWorkOrderSummaries()
            ).map((item) => item.id);
          } else {
            // Pausing retains every committed operation. Allow accepted writers to settle first.
            await Promise.allSettled([...writes.current]);
          }
          if (!canChange()) throw new OfflineError('CONTEXT_CHANGED');
          await writeOfflinePreference(context, next);
          // A write accepted in the foreground may finish after backgrounding.
          // Keep memory consistent with the durable choice for this context.
          if (!isCurrent()) return;
          if (next) {
            dispatch(removePreparedTasks(preparedToProject));
            dispatch(removePreparedLabors(preparedToProject));
            dispatch(removePreparedWorkOrders(preparedToProject));
            dispatch(removePreparedComments(preparedToProject));
          }
          localChoice.current = next;
          setPreferenceOn(next);
          setError(null);
          if (next && protectedWork.current) {
            if (accessGate.current === 'denied') changeGate('locked');
            else if (accessGate.current !== 'locked') lockAccess();
            setLockIssue('none');
            void requestUnlock.current();
          } else if (next) {
            if (accessGate.current === 'denied') {
              changeGate('open');
              setLockIssue('none');
              observePrepared();
            }
            void repo
              .getPreparationRequests()
              .then((requests) => {
                if (!isCurrent() || !localChoice.current) return;
                setPreparations(requests);
                void requestEligibleSync.current('enabled').catch(reportError);
              })
              .catch(reportError);
          }
        } finally {
          if (currentSequence === sequence.current)
            changingChoice.current = false;
          if (isCurrent()) setPreferenceChanging(false);
        }
      };
      const initialItems = await repo.getPreparedWorkOrderSummaries();
      const needsLock = await hasProtectedWork(initialItems);
      if (!isCurrent()) return;
      if (authRef.current.hasCreatePermission(PermissionEntity.WORK_ORDERS)) {
        try {
          publishCreationOptions(
            (await repo.hasWorkOrderCreationOptions()) ? 'ready' : 'missing'
          );
        } catch {
          publishCreationOptions('failed');
        }
      }
      if (!isCurrent()) return;
      protectedWork.current = needsLock;
      acceptPrepared(initialItems);
      if (supported) {
        const queueNotification = async ({
          date,
          request
        }: Notifications.Notification) => {
          const { data, body } = request.content;
          const id = Number(data?.id);
          if (
            data?.type !== 'WORK_ORDER' ||
            !Number.isSafeInteger(id) ||
            id <= 0 ||
            !body ||
            !Number.isFinite(date) ||
            !canQueue() ||
            !network.current
          )
            return;
          // Expo SDK 53 serializes iOS notification dates in seconds and Android dates in milliseconds.
          const receivedAt = Platform.OS === 'ios' ? date * 1000 : date;
          const notificationId = await client.findReceivedWorkOrderNotification(
            id,
            body,
            receivedAt
          );
          if (notificationId !== undefined && canQueue())
            await updateQueue([id], 'NOTIFICATION', notificationId);
        };
        let tapped: Notifications.Notification | null = null;
        resumeNotification.current = () => {
          if (!tapped || !canQueue() || !network.current) return;
          const notification = tapped;
          tapped = null;
          // The existing navigation listener still handles opening the fiche.
          try {
            Notifications.clearLastNotificationResponse();
          } catch {}
          void queueNotification(notification).catch(() => undefined);
        };
        const received = Notifications.addNotificationReceivedListener(
          (notification) => {
            void queueNotification(notification).catch(() => undefined);
          }
        );
        const onTap = ({
          notification
        }: Notifications.NotificationResponse) => {
          if (
            !isCurrent() ||
            !localChoice.current ||
            notification.request.content.data?.type !== 'WORK_ORDER'
          )
            return;
          tapped = notification;
          resumeNotification.current();
        };
        const response =
          Notifications.addNotificationResponseReceivedListener(onTap);
        try {
          const last = Notifications.getLastNotificationResponse();
          if (last) onTap(last);
        } catch {
          // Cold start delivery is optional, like foreground push delivery.
        }
        let routeKey = navigationRef.getCurrentRoute()?.key;
        const stopNavigation = navigationRef.addListener('state', () => {
          const route = navigationRef.getCurrentRoute();
          if (routeKey === route?.key) return;
          routeKey = route?.key;
          if (!canQueue() || !network.current || !canPrepareCopy()) return;
          void (async () => {
            const hasWork =
              (await repo.getPreparationRequests()).some(
                (request) => request.state !== 'FAILED'
              ) ||
              (await repo.getRetirementCandidates('closure')).length > 0 ||
              ([...preparedIds.current].filter((id) => id > 0).length >
                OFFLINE_LIMITS.preparedWorkOrders &&
                (await repo.getRetirementCandidates('capacity')).length > 0) ||
              (route?.name !== 'AddWorkOrder' &&
                (await repo.pendingLocalCreations()).length > 0);
            if (hasWork && canQueue())
              await requestEligibleSync.current('navigation');
          })().catch((error) => {
            if (isCurrent()) reportError(error);
          });
        });
        stopPreparationEvents = () => {
          received.remove();
          response.remove();
          stopNavigation();
        };
        const requests = await repo.getPreparationRequests();
        if (isCurrent()) setPreparations(requests);
      }
      setPreparedRuntime({
        hasPreparation: (id) =>
          localChoice.current &&
          accessGate.current !== 'denied' &&
          isCurrent() &&
          preparedIds.current.has(id),
        refresh: (id) =>
          canUseOfflineFeature()
            ? sync.refresh(id)
            : Promise.reject(new OfflineError('OFFLINE_DISABLED')),
        ingestTask: async (id, task) => {
          if (isCurrent()) await repo.ingestServerTask(id, task as any);
        },
        ingestWorkOrder: async (workOrder) => {
          if (isCurrent()) await repo.ingestServerWorkOrder(workOrder);
        },
        ingestComment: async (id, comment) => {
          if (isCurrent()) await repo.ingestServerComment(id, comment);
        },
        removeComment: async (id, commentId) => {
          if (isCurrent()) await repo.removeServerComment(id, commentId);
        },
        runConnectedComment: (workOrderId, action) =>
          sync.runConnected(async () => {
            if (
              !isCurrent() ||
              !canUseOfflineFeature() ||
              !(await checkAccess.current()) ||
              !canUseOfflineFeature() ||
              !network.current
            )
              throw new OfflineError('NETWORK_UNAVAILABLE');
            const target = await repo.getWorkOrderProjection(workOrderId);
            if (!target?.available) throw new OfflineError('EDIT_FORBIDDEN');
            if (!canUseOfflineFeature())
              throw new OfflineError('NETWORK_UNAVAILABLE');
            return action();
          }),
        runConnectedLabor: (workOrderId, action) =>
          sync.runConnected(async () => {
            if (
              !isCurrent() ||
              !canUseOfflineFeature() ||
              !(await checkAccess.current()) ||
              !canUseOfflineFeature() ||
              !network.current
            )
              throw new OfflineError('NETWORK_UNAVAILABLE');
            const target = await repo.getWorkOrderProjection(workOrderId);
            if (!target?.available || !target.canEdit)
              throw new OfflineError('EDIT_FORBIDDEN');
            if (!canUseOfflineFeature())
              throw new OfflineError('NETWORK_UNAVAILABLE');
            return action();
          }),
        markUnavailable: (id, reason) => repo.markUnavailable(id, reason),
        patchTask: async (workOrderId, taskId, patch) => {
          if (
            !isCurrent() ||
            !canUseOfflineFeature() ||
            !(await checkAccess.current()) ||
            !canUseOfflineFeature() ||
            !network.current
          )
            throw new OfflineError('NETWORK_UNAVAILABLE');
          return sync.patchTask(workOrderId, taskId, patch);
        }
      });
      unregister = registerOfflineLifecycle({
        beforeContextChange: async (reason) => {
          setTransitioning(true);
          lockAccess();
          sync.cancelTransfers();
          try {
            await Promise.allSettled([...writes.current]);
            if (failedWrites.current.size)
              throw new OfflineError('STORAGE_FAILED');
          } catch (failure) {
            if (reason !== 'logout') {
              setTransitioning(false);
              throw failure;
            }
          }
          sync.suspend();
          canWrite.current = false;
          try {
            await closeOfflineDocument();
            await database.write(async () => {});
            if (
              failedWrites.current.size ||
              (await repo.hasUnresolved()) ||
              (await repo.getPendingReleases()).length > 0
            )
              Alert.alert(t('offline_pending'), t('offline_leave_context'));
          } catch (failure) {
            if (reason !== 'logout') {
              setTransitioning(false);
              throw failure;
            }
            Alert.alert(t('offline_pending'), t('offline_leave_context'));
          }
          setPreparedRuntime(null);
          setReadable(false);
          setPrepared([]);
          setPreparations([]);
          setRepository(null);
        }
      });
      if (isCurrent()) {
        if (!needsLock) observePrepared();
        setupComplete = true;
        requestUnlock.current = unlock;
        requestRenewal.current = renew;
        changeGate(needsLock ? 'locked' : 'open');
        setLockIssue(needsLock && !localAllowed ? 'authorization' : 'none');
        setInitialized(true);
        resumeNotification.current();
        if (needsLock && foreground.current && localChoice.current) {
          if (!localAllowed && network.current && !authRef.current.localSession)
            void requestRenewal.current();
          else void requestUnlock.current();
        }
        if (!needsLock && foreground.current && network.current)
          void requestEligibleSync.current('start').catch(reportError);
      }
    };
    void setup()
      .catch((failure) => {
        if (
          active &&
          currentSequence === sequence.current &&
          authGeneration === sessionGeneration()
        ) {
          lockAccess(
            (failure as { code?: string })?.code ===
              'OFFLINE_PREFERENCE_READ_FAILED'
              ? 'preference'
              : 'storage'
          );
          reportError(failure);
        }
      })
      .finally(() => {
        if (
          active &&
          currentSequence === sequence.current &&
          authGeneration === sessionGeneration()
        )
          setInitialized(true);
      });
    return () => {
      active = false;
      stopPreparedObservation.current();
      stopPreparedObservation.current = noop;
      startPreparedObservation.current = noop;
      unregister();
      stopPreparationEvents();
      if (expiryTimer) clearTimeout(expiryTimer);
      coordinator.current?.suspend();
      setPreparedRuntime(null);
      failedWrites.current.clear();
    };
  }, [
    auth.isAuthenticated,
    auth.user?.id,
    auth.user?.companyId,
    supported,
    authGeneration,
    setupRetry
  ]);

  const persist = <T,>(
    action: (acceptedAccess: () => Promise<boolean>) => Promise<T>
  ): Promise<T> => {
    if (sessionChangeInProgress())
      return Promise.reject(new OfflineError('CONTEXT_BUSY'));
    // Admission is synchronous. A write already accepted may finish while
    // the app is in the background; new actions still require the foreground.
    if (!canUseOfflineFeature() || !canWrite.current)
      return Promise.reject(new OfflineError('OFFLINE_DISABLED'));
    const generation = sessionGeneration();
    const acceptedAccess = () => {
      if (generation !== sessionGeneration()) return Promise.resolve(false);
      // A write admitted while unlocked may finish after backgrounding, when
      // SecureStore can no longer be read until the phone is unlocked again.
      if (!foreground.current) return Promise.resolve(true);
      return checkAccess.current();
    };
    // Reserve the lane before any SecureStore/database await so keystrokes cannot overtake one another.
    const writing = writeLane.current.then(() => {
      if (generation !== sessionGeneration())
        throw new OfflineError('OFFLINE_DISABLED');
      return action(acceptedAccess);
    });
    writeLane.current = writing.catch(() => {});
    writes.current.add(writing);
    void writing.then(
      () => writes.current.delete(writing),
      () => writes.current.delete(writing)
    );
    return writing;
  };
  const persistTime = <T,>(
    action: (repo: OfflineRepository) => Promise<T>,
    submit = false
  ): Promise<T> =>
    persist(async (acceptedAccess) => {
      if (!repository || !(await acceptedAccess()))
        throw new OfflineError('OFFLINE_DISABLED');
      const result = await action(repository);
      if (submit)
        void requestEligibleSync.current('submission').catch(reportError);
      return result;
    });
  const projectionsOpen =
    enabled &&
    !preferenceChanging &&
    gateForOwner === 'unlocked' &&
    readable &&
    !transitioning;
  // A mounted handler may retain an older context value. Check again at the
  // method boundary so it cannot start a new repository read after locking.
  const exposedRepository = useMemo(
    () =>
      repository &&
      new Proxy(repository, {
        get(target, property) {
          const member = Reflect.get(target, property, target);
          if (typeof member !== 'function') return member;
          return (...args: unknown[]) => {
            if (!canUseOfflineFeature())
              throw new OfflineError('OFFLINE_DISABLED');
            return member.apply(target, args);
          };
        }
      }),
    [repository]
  );
  const lockVisible =
    supported &&
    auth.isAuthenticated &&
    (lockIssue === 'preference' ||
      (preferenceOwner !== ownerKey && gateForOwner === 'checking') ||
      (preferenceEnabled &&
        (gateForOwner === 'checking' ||
          gateForOwner === 'locked' ||
          (eligibilityDenied && (!transportAvailable || auth.localSession)))));
  useEffect(() => {
    if (enabled && initialized && transportAvailable && lockIssue === 'authorization')
      void requestRenewal.current();
  }, [enabled, initialized, transportAvailable, lockIssue]);
  const value: OfflineContextValue = {
    beginWorkOrderCreation: () => openCreation.current(),
    endWorkOrderCreation: () => closeCreation.current(),
    creationOptionsStatus:
      enabled &&
      !lockVisible &&
      !preferenceChanging &&
      !transitioning &&
      auth.isAuthenticated &&
      auth.user &&
      auth.hasCreatePermission(PermissionEntity.WORK_ORDERS) &&
      creationOptions?.owner === repository
        ? creationOptions.status
        : null,
    commitWorkOrderCreation: (input, previousId, incomplete) =>
      persistTime(async (repo) => {
        if (!authRef.current.hasCreatePermission(PermissionEntity.WORK_ORDERS))
          throw new OfflineError('EDIT_FORBIDDEN');
        const id = await repo.commitWorkOrderCreation(
          input,
          auth.user.companyId,
          auth.user.id,
          previousId,
          incomplete,
          authRef.current.hasViewPermission(PermissionEntity.WORK_ORDERS)
        );
        protectedWork.current = true;
        return id;
      }, true),
    saveStatusDraft: (id, input, revision) => {
      const writing = persistTime((repo) =>
        repo.saveStatusDraft(id, input, revision)
      );
      const key = `work-order:${id}:status`;
      void writing.then(
        () => failedWrites.current.delete(key),
        () => failedWrites.current.add(key)
      );
      return writing;
    },
    submitStatusDraft: (id, revision, input, removeAfterSync) =>
      persistTime((repo) => {
        if (failedWrites.current.has(`work-order:${id}:status`))
          throw new OfflineError('STORAGE_FAILED');
        return repo.submitStatusDraft(id, revision, input, removeAfterSync);
      }, true),
    abandonStatusDraft: (id, revision) =>
      persist(async () => {
        if (!repository) throw new OfflineError('OFFLINE_DISABLED');
        await repository.abandonStatusDraft(id, revision);
        failedWrites.current.delete(`work-order:${id}:status`);
      }),
    reviewStatusOperation: (
      id,
      draftRevision,
      serverRevision,
      activeTimerRuns
    ) =>
      persistTime((repo) =>
        repo.reviewStatusOperation(
          id,
          draftRevision,
          serverRevision,
          activeTimerRuns
        )
      ),
    startTimer: (id) => persistTime((repo) => repo.startTimer(id), true),
    stopTimer: (id, revision, expectedServerTimer) =>
      persistTime(
        (repo) => repo.stopTimer(id, revision, expectedServerTimer),
        true
      ),
    commitManualTime: (id, input, revision) =>
      persistTime((repo) => repo.commitManualTime(id, input, revision), true),
    abandonManualTimeDraft: (id, revision) =>
      persist(async () => {
        if (!repository) throw new OfflineError('OFFLINE_DISABLED');
        await repository.abandonManualTimeDraft(id, revision);
        failedWrites.current.delete(`work-order:${id}:manual-time`);
      }),
    reviewTimeOperation: (id, version, preserve, statusRevision) =>
      persistTime((repo) =>
        repo.reviewTimeOperation(id, version, preserve, statusRevision)
      ),
    saveTimerReview: (id, input, revision) =>
      persistTime((repo) => repo.saveTimerReview(id, input, revision)),
    submitReviewedTimer: (id, revision) =>
      persistTime((repo) => repo.submitReviewedTimer(id, revision), true),
    abandonTimeDraft: (id, revision) =>
      persist(async () => {
        if (!repository) throw new OfflineError('OFFLINE_DISABLED');
        await repository.abandonTimeDraft(id, revision);
      }),
    enabled,
    preferenceEnabled,
    eligibilityDenied,
    preferenceChanging,
    setPreference: (next) =>
      authGeneration === sessionGeneration() && !sessionChangeInProgress()
        ? changePreference.current(next)
        : Promise.reject(new OfflineError('CONTEXT_CHANGED')),
    initialized,
    lockVisible,
    readable: projectionsOpen,
    writable: projectionsOpen,
    networkAvailable: enabled
      ? transportAvailable && !auth.localSession && !serverIssue
      : networkAvailable,
    serverConnectionIssue: transportAvailable ? serverIssue : null,
    retryConnection: async () => {
      if (!enabled || !network.current) return;
      if (accessGate.current === 'locked') await requestRenewal.current();
      else await requestEligibleSync.current('connection').catch(() => {});
    },
    syncing,
    error,
    errorSequence,
    syncSuccessSequence,
    repository: projectionsOpen ? exposedRepository : null,
    prepared: projectionsOpen ? prepared : [],
    preparations:
      enabled && !transitioning && (projectionsOpen || gateForOwner === 'open')
        ? preparations
        : [],
    reportError,
    sync: async () => {
      if (!enabled || authGeneration !== sessionGeneration()) return;
      setError(null);
      try {
        await requestEligibleSync.current('manual');
      } catch (failure) {
        reportError(failure);
      }
    },
    prepareMany: async (ids) => {
      if (
        !enabled ||
        !initialized ||
        authGeneration !== sessionGeneration() ||
        !foreground.current ||
        changingChoice.current ||
        sessionChangeInProgress() ||
        (accessGate.current !== 'open' && accessGate.current !== 'unlocked')
      )
        throw new OfflineError('OFFLINE_DISABLED');
      setError(null);
      await enqueuePreparations.current(ids, 'MANUAL');
    },
    prepareOnOpen: (id) => {
      if (
        !enabled ||
        !initialized ||
        authGeneration !== sessionGeneration() ||
        !foreground.current ||
        changingChoice.current ||
        sessionChangeInProgress() ||
        (accessGate.current !== 'open' && accessGate.current !== 'unlocked')
      )
        return false;
      void enqueuePreparations.current([id], 'OPEN').catch((error) => {
        if (authGeneration === sessionGeneration()) reportError(error);
      });
      return true;
    },
    removeCleanPreparation: async (id) => {
      if (!canUseOfflineFeature() || authGeneration !== sessionGeneration())
        throw new OfflineError('OFFLINE_DISABLED');
      await coordinator.current?.removePreparation(id, true);
      if (authGeneration === sessionGeneration())
        void requestEligibleSync.current('place-freed').catch(reportError);
    },
    refresh: async (id) => {
      if (!canUseOfflineFeature()) throw new OfflineError('SYNC_PAUSED');
      if (coordinator.current) await coordinator.current.refresh(id);
    },
    removePreparation: async (id) => {
      if (!canUseOfflineFeature()) throw new OfflineError('OFFLINE_DISABLED');
      if (coordinator.current) await coordinator.current.removePreparation(id);
    },
    removeServerAttachment: async (workOrderId, fileId, image) => {
      const sync = coordinator.current;
      const generation = sessionGeneration();
      if (
        !sync ||
        !canUseOfflineFeature() ||
        !canWrite.current ||
        !(await checkAccess.current()) ||
        !canUseOfflineFeature()
      )
        throw new OfflineError('OFFLINE_DISABLED');
      if (
        sessionChangeInProgress() ||
        generation !== sessionGeneration() ||
        sync !== coordinator.current
      )
        throw new OfflineError('CONTEXT_CHANGED');
      return sync.removeServerAttachment(workOrderId, fileId, image);
    },
    retryFileImport: (id) =>
      persist(async (acceptedAccess) => {
        if (!fileStore.current || !(await acceptedAccess()))
          throw new OfflineError('OFFLINE_DISABLED');
        await fileStore.current.retryFileImport(id);
      }),
    removeDraftFile: (workOrderId, target, id, revision) =>
      persist(async (acceptedAccess) => {
        if (!repository || !(await acceptedAccess()))
          throw new OfflineError('OFFLINE_DISABLED');
        await repository.removeDraftFile(workOrderId, target, id, revision);
        await fileStore.current?.cleanup();
      }),
    commitAttachments: (id, target, files, baseImageId, revision) =>
      persistTime(async (repo) => {
        const commit = (ids: string[]) =>
          repo.commitAttachments(id, target, ids, baseImageId, revision);
        if (!files.length) {
          await commit([]);
          return;
        }
        if (!fileStore.current) throw new OfflineError('OFFLINE_DISABLED');
        await fileStore.current.importFiles(
          id,
          target,
          files,
          (target.taskId ? 35 : 7) * 1024 * 1024,
          commit
        );
      }, true),
    abandonAttachmentDraft: (workOrderId, revision, taskId) =>
      persist(async () => {
        if (!repository) throw new OfflineError('OFFLINE_DISABLED');
        await repository.abandonAttachmentDraft(workOrderId, revision, taskId);
        await fileStore.current?.cleanup();
      }),
    restoreFileOperation: (id, revision, imageId) =>
      persist(async (acceptedAccess) => {
        if (!repository || !(await acceptedAccess()))
          throw new OfflineError('OFFLINE_DISABLED');
        await repository.restoreFileOperation(id, revision, imageId);
      }),
    abandonOperation: (id) =>
      persist(async () => {
        if (!repository) throw new OfflineError('OFFLINE_DISABLED');
        await repository.abandonOperation(id);
        await fileStore.current?.cleanup();
      }),
    abandonDeletedCreationDraft: (workOrderId, id, revision) =>
      persist(async () => {
        if (!repository) throw new OfflineError('OFFLINE_DISABLED');
        await repository.abandonDeletedCreationDraft(workOrderId, id, revision);
        await fileStore.current?.cleanup();
      }),
    downloadFile: async (workOrderId, id) => {
      if (
        !coordinator.current ||
        !canUseOfflineFeature() ||
        !(await checkAccess.current()) ||
        !canUseOfflineFeature()
      )
        throw new OfflineError('OFFLINE_DISABLED');
      await coordinator.current.downloadFile(workOrderId, id);
    },
    openFile: async (id) => {
      if (
        !fileStore.current ||
        !canUseOfflineFeature() ||
        !(await checkAccess.current()) ||
        !canUseOfflineFeature()
      )
        throw new OfflineError('OFFLINE_DISABLED');
      await fileStore.current.openFile(id);
    },
    removeLocalCopy: (id) =>
      persist(async (acceptedAccess) => {
        if (!fileStore.current || !(await acceptedAccess()))
          throw new OfflineError('OFFLINE_DISABLED');
        await fileStore.current.removeLocalCopy(id);
      }),
    commitTaskField: (id, taskId, field, value, version) =>
      persistTime(
        (repo) => repo.commitTaskField(id, taskId, field, value, version),
        true
      ),
    publishComment: (id, content, files, revision) =>
      persistTime(async (repo) => {
        if (!files.length)
          return repo.publishComment(id, content, [], revision);
        if (!fileStore.current) throw new OfflineError('OFFLINE_DISABLED');
        await fileStore.current.importFiles(
          id,
          { kind: 'COMMENT' },
          files,
          35 * 1024 * 1024,
          (ids) => repo.publishComment(id, content, ids, revision)
        );
      }, true),
    changeComment: (workOrderId, commentId, baseCommentUpdatedAt, content) =>
      persistTime((repo) =>
        repo.changeComment(workOrderId, commentId, baseCommentUpdatedAt, content), true),
    editQueuedComment: (operationId, content) =>
      persistTime((repo) => repo.editQueuedComment(operationId, content), true),
    resolveCommentMutation: (operationId, serverUpdatedAt, keepLocal) =>
      persistTime((repo) =>
        repo.resolveCommentMutation(operationId, serverUpdatedAt, keepLocal), true),
    abandonCommentDraft: (workOrderId, revision) =>
      persist(async () => {
        if (!repository) throw new OfflineError('OFFLINE_DISABLED');
        await repository.abandonCommentDraft(workOrderId, revision);
        await fileStore.current?.cleanup();
      }),
    settleTaskField: (
      id,
      taskId,
      field,
      operationId,
      value,
      version,
      keepLocal
    ) =>
      persistTime(
        (repo) =>
          repo.settleTaskField(
            id,
            taskId,
            field,
            operationId,
            value,
            version,
            keepLocal
          ),
        keepLocal
      )
  };
  return (
    <OfflineContext.Provider value={value}>
      <View style={styles.container}>
        {children}
        {lockVisible && (
          <View style={styles.immediateMask} pointerEvents="auto" />
        )}
      </View>
      <Modal
        visible={lockVisible}
        animationType="none"
        presentationStyle="fullScreen"
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => undefined}
      >
        <OfflineLockScreen
          networkAvailable={transportAvailable}
          waiting={gateForOwner === 'checking'}
          unlocking={unlocking || renewing}
          issue={lockIssue}
          onRetry={() => {
            if (requestUnlock.current === noop)
              setSetupRetry((value) => value + 1);
            else if (['authorization', 'denied', 'server'].includes(lockIssue))
              void requestRenewal.current();
            else void requestUnlock.current();
          }}
          onLogout={() => void auth.logout().catch(reportError)}
        />
      </Modal>
    </OfflineContext.Provider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  immediateMask: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#ffffff',
    zIndex: 1000,
    elevation: 1000
  }
});
