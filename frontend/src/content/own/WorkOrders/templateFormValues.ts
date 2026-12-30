import type { PartQuantityMiniDTO } from 'src/models/owns/partQuantity';
import type { Task } from 'src/models/owns/tasks';
import { getPriorityLabel } from 'src/utils/formatters';
import type {
  TemplateTask,
  WorkOrderTemplate
} from 'src/slices/workOrderTemplate';

export const templateFormValues = (
  template: WorkOrderTemplate,
  t: (key: string) => string
) => ({
  title: template.title,
  description: template.description,
  priority: {
    label: getPriorityLabel(template.priority, t),
    value: template.priority
  },
  tasks: template.tasks.map((task, index) => ({
    id: -(index + 1),
    taskBase: {
      id: null,
      label: task.label,
      taskType: task.taskType,
      options: task.options.map((label, optionIndex) => ({
        id: -(optionIndex + 1),
        label
      }))
    },
    notes: '',
    images: []
  })),
  plannedParts: template.parts.map((part, index) => ({
    id: -(index + 1),
    quantity: part.quantity,
    part: { id: part.partId, name: part.partName ?? String(part.partId) }
  }))
});

const positiveId = (id?: number) =>
  Number.isSafeInteger(id) && id > 0 ? id : undefined;

const serializeTemplateTasks = (tasks: Task[] = [], includeAssignments = false) =>
  tasks.map(({ taskBase }) => ({
    label: taskBase.label,
    taskType: taskBase.taskType as TemplateTask['taskType'],
    options:
      taskBase.taskType === 'MULTIPLE'
        ? (taskBase.options ?? []).map(({ label }) => label)
        : [],
    ...(includeAssignments && {
      userId: positiveId(taskBase.user?.id),
      assetId: positiveId(taskBase.asset?.id)
    })
  }));

const serializeTemplateParts = (parts: PartQuantityMiniDTO[] = []) =>
  parts.map(({ part, quantity }) => ({ partId: part.id, quantity }));

export const templateLines = (
  tasks?: Task[],
  parts?: PartQuantityMiniDTO[],
  includeAssignments = false
) => {
  const templateTasks = serializeTemplateTasks(tasks, includeAssignments);
  const plannedParts = serializeTemplateParts(parts);
  if (
    templateTasks.some((task) => String(task.taskType) === 'METER') ||
    plannedParts.some(
      ({ quantity }) => !Number.isFinite(quantity) || quantity <= 0
    )
  )
    return null;

  return { templateTasks, plannedParts };
};
