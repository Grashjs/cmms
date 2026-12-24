import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import type {
  SavedWorkOrderView,
  WorkOrderViewConfiguration
} from 'src/models/owns/workOrderView';
import type { RootState } from 'src/store';
import api, { getErrorMessage } from 'src/utils/api';
import { revertAll } from 'src/utils/redux';

const path = 'work-orders/saved-views';

interface SavedWorkOrderViewsState {
  scope?: string;
  views: SavedWorkOrderView[];
  loadStatus: 'idle' | 'loading' | 'ready' | 'failed';
  loadRequestId?: string;
  saveRequestId?: string;
  saveError?: string;
}

const initialState: SavedWorkOrderViewsState = {
  views: [],
  loadStatus: 'idle'
};

type Change = { scope: string } & (
  | {
      action: 'create';
      name: string;
      configuration: WorkOrderViewConfiguration;
    }
  | { action: 'rename'; id: number; name: string }
  | { action: 'delete'; id: number }
);

type ChangeResult =
  | { action: 'create' | 'rename'; view: SavedWorkOrderView }
  | { action: 'delete'; id: number };

export const loadSavedWorkOrderViews = createAsyncThunk<
  SavedWorkOrderView[],
  string
>('savedWorkOrderViews/load', (_scope, { signal }) =>
  api.get<SavedWorkOrderView[]>(path, { signal })
);

export const changeSavedWorkOrderView = createAsyncThunk<
  ChangeResult,
  Change,
  { state: RootState; rejectValue: string }
>(
  'savedWorkOrderViews/change',
  async (change, { signal, rejectWithValue }) => {
    try {
      if (change.action === 'create') {
        const view = await api.post<SavedWorkOrderView>(
          path,
          { name: change.name, configuration: change.configuration },
          { signal }
        );
        return { action: 'create', view };
      }

      const url = `${path}/${change.id}`;
      if (change.action === 'rename') {
        const view = await api.patch<SavedWorkOrderView>(
          url,
          { name: change.name },
          { signal }
        );
        return { action: 'rename', view };
      }

      await api.deletes(url, { raw: true, signal });
      return { action: 'delete', id: change.id };
    } catch (error) {
      return rejectWithValue(getErrorMessage(error, ''));
    }
  },
  {
    condition: ({ scope }, { getState }) => {
      const state = getState().savedWorkOrderViews;
      return (
        state.scope === scope &&
        state.loadStatus === 'ready' &&
        !state.saveRequestId
      );
    }
  }
);

const slice = createSlice({
  name: 'savedWorkOrderViews',
  initialState,
  reducers: {
    clearSavedWorkOrderViewError(state) {
      state.saveError = undefined;
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(revertAll, () => initialState)
      .addCase(loadSavedWorkOrderViews.pending, (_state, { meta }) => ({
        ...initialState,
        scope: meta.arg,
        loadStatus: 'loading',
        loadRequestId: meta.requestId
      }))
      .addCase(
        loadSavedWorkOrderViews.fulfilled,
        (state, { meta, payload }) => {
          if (state.loadRequestId !== meta.requestId) return;
          state.loadRequestId = undefined;
          state.loadStatus = 'ready';
          state.views = payload;
        }
      )
      .addCase(loadSavedWorkOrderViews.rejected, (state, { meta }) => {
        if (state.loadRequestId !== meta.requestId) return;
        state.loadRequestId = undefined;
        state.loadStatus = meta.aborted ? 'idle' : 'failed';
      })
      .addCase(changeSavedWorkOrderView.pending, (state, { meta }) => {
        state.saveRequestId = meta.requestId;
        state.saveError = undefined;
      })
      .addCase(
        changeSavedWorkOrderView.fulfilled,
        (state, { meta, payload }) => {
          if (state.saveRequestId !== meta.requestId) return;
          state.saveRequestId = undefined;
          if (payload.action === 'delete') {
            state.views = state.views.filter((view) => view.id !== payload.id);
          } else if (payload.action === 'create') {
            state.views.push(payload.view);
          } else {
            state.views = state.views.map((view) =>
              view.id === payload.view.id ? payload.view : view
            );
          }
        }
      )
      .addCase(
        changeSavedWorkOrderView.rejected,
        (state, { meta, payload }) => {
          if (state.saveRequestId !== meta.requestId) return;
          state.saveRequestId = undefined;
          if (!meta.aborted) state.saveError = payload ?? '';
        }
      );
  }
});

export const { clearSavedWorkOrderViewError } = slice.actions;
export const reducer = slice.reducer;
