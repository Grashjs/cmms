import type { PartQuantityMiniDTO } from 'src/models/owns/partQuantity';
import type { Task } from 'src/models/owns/tasks';
import type {
  TemplateTask,
  WorkOrderTemplate
} from 'src/slices/workOrderTemplate';

export const templateFormValues = (template: WorkOrderTemplate) => ({
  title: template.title,
  description: template.description,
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

export const serializeTemplateTasks = (tasks: Task[] = []): TemplateTask[] =>
  tasks.map(({ taskBase }) => ({
    label: taskBase.label,
    taskType: taskBase.taskType as TemplateTask['taskType'],
    options: (taskBase.options ?? []).map(({ label }) => label)
  }));

export const serializeTemplateParts = (parts: PartQuantityMiniDTO[] = []) =>
  parts.map(({ part, quantity }) => ({ partId: part.id, quantity }));
