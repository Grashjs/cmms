import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import type { TaskType } from 'src/models/owns/tasks';
import type { Priority } from 'src/models/owns/workOrder';
import type { RootState } from 'src/store';
import api from 'src/utils/api';
import { revertAll } from 'src/utils/redux';

export interface TemplateTask {
  label: string;
  taskType: Exclude<TaskType, 'METER'>;
  options: string[];
}
export interface TemplatePart {
  partId: number;
  partName?: string;
  quantity: number;
}
export interface WorkOrderTemplateInput {
  name: string;
  title: string;
  description: string;
  priority: Priority;
  tasks: TemplateTask[];
  parts: TemplatePart[];
}
export interface WorkOrderTemplate extends WorkOrderTemplateInput {
  id: number;
}
interface TemplateList {
  required: boolean;
  templates: WorkOrderTemplate[];
}
type TemplateChange =
  | { action: 'save'; template: WorkOrderTemplateInput; id?: number }
  | { action: 'delete'; id: number }
  | { action: 'require'; required: boolean };
interface TemplateState extends TemplateList {
  scope?: string;
  requestId?: string;
  status: 'idle' | 'pending' | 'ready' | 'failed';
}
const path = 'work-order-templates';
const initialState: TemplateState = {
  required: false,
  templates: [],
  status: 'idle'
};
export const fetchWorkOrderTemplates = createAsyncThunk<TemplateList, string>(
  'workOrderTemplates/fetch',
  (_scope, { signal }) => api.get(path, { signal })
);
export const changeWorkOrderTemplates = createAsyncThunk<
  TemplateList,
  TemplateChange & { scope: string },
  { state: RootState }
>(
  'workOrderTemplates/change',
  (change, { signal }) => {
    if (change.action === 'delete')
      return api.deletes(`${path}/${change.id}`, { signal });
    if (change.action === 'require')
      return api.put(`${path}/requirement`, {
        signal,
        body: JSON.stringify({ required: change.required })
      });
    return change.id == null
      ? api.post(path, change.template, { signal })
      : api.put(`${path}/${change.id}`, {
          signal,
          body: JSON.stringify(change.template)
        });
  },
  {
    condition: ({ scope }, { getState }) => {
      const templateState = getState().workOrderTemplates;
      return (
        templateState.scope === scope && templateState.status !== 'pending'
      );
    }
  }
);
const slice = createSlice({
  name: 'workOrderTemplates',
  initialState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(revertAll, () => initialState)
      .addCase(fetchWorkOrderTemplates.pending, (state, { meta }) => {
        if (state.scope !== meta.arg) {
          state.scope = meta.arg;
          state.templates = [];
          state.required = false;
        }
        state.requestId = meta.requestId;
        state.status = 'pending';
      })
      .addCase(changeWorkOrderTemplates.pending, (state, { meta }) => {
        if (state.scope !== meta.arg.scope) return;
        state.requestId = meta.requestId;
        state.status = 'pending';
      })
      .addMatcher(
        (
          action
        ): action is
          | ReturnType<typeof fetchWorkOrderTemplates.fulfilled>
          | ReturnType<typeof changeWorkOrderTemplates.fulfilled> =>
          fetchWorkOrderTemplates.fulfilled.match(action) ||
          changeWorkOrderTemplates.fulfilled.match(action),
        (state, { meta, payload }) => {
          if (state.requestId !== meta.requestId) return;
          state.templates = payload.templates;
          state.required = payload.required;
          state.status = 'ready';
          state.requestId = undefined;
        }
      )
      .addMatcher(
        (
          action
        ): action is
          | ReturnType<typeof fetchWorkOrderTemplates.rejected>
          | ReturnType<typeof changeWorkOrderTemplates.rejected> =>
          fetchWorkOrderTemplates.rejected.match(action) ||
          changeWorkOrderTemplates.rejected.match(action),
        (state, { meta }) => {
          if (state.requestId !== meta.requestId) return;
          state.status = meta.aborted ? 'idle' : 'failed';
          state.requestId = undefined;
        }
      );
  }
});
export const reducer = slice.reducer;
