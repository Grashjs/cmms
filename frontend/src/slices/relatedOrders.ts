import { createAsyncThunk, createSlice, PayloadAction } from '@reduxjs/toolkit';
import { Page, SearchCriteria } from 'src/models/owns/page';
import PurchaseOrder from 'src/models/owns/purchaseOrder';
import WorkOrder from 'src/models/owns/workOrder';
import api, { getErrorMessage } from 'src/utils/api';
import { revertAll } from 'src/utils/redux';

export type RelatedOrderSource = 'purchaseOrder' | 'workOrder';

export type RelatedOrder = {
  id: number;
  name?: string;
  title?: string;
  customId?: string;
  canUnlink?: boolean;
};

type SearchResult = PurchaseOrder | WorkOrder;

interface RelatedOrderEntry {
  related: RelatedOrder[];
  results: SearchResult[] | null;
  lastPage: boolean;
  loading: boolean;
  searching: boolean;
  busy: boolean;
  error: string;
  searchError: string;
  loadRequestId: string | null;
  searchRequestId: string | null;
}

interface RelatedOrdersState {
  byKey: Record<string, RelatedOrderEntry>;
}

export const emptyRelatedOrders: RelatedOrderEntry = {
  related: [],
  results: null,
  lastPage: true,
  loading: true,
  searching: false,
  busy: false,
  error: '',
  searchError: '',
  loadRequestId: null,
  searchRequestId: null
};

const initialState: RelatedOrdersState = { byKey: {} };

function entry(state: RelatedOrdersState, key: string): RelatedOrderEntry {
  if (!state.byKey[key]) state.byKey[key] = { ...emptyRelatedOrders };
  return state.byKey[key];
}

interface RequestArgs {
  key: string;
  source: RelatedOrderSource;
  id: number;
  errorFallback: string;
}

function relatedPath(source: RelatedOrderSource, id: number): string {
  return source === 'purchaseOrder'
    ? `purchase-orders/${id}/work-orders`
    : `work-orders/${id}/purchase-orders`;
}

function linkPath(source: RelatedOrderSource, id: number, target: number) {
  return `purchase-orders/${source === 'purchaseOrder' ? id : target}/work-orders/${
    source === 'purchaseOrder' ? target : id
  }`;
}

export const loadRelatedOrders = createAsyncThunk(
  'relatedOrders/load',
  async (args: RequestArgs, { signal, rejectWithValue }) => {
    try {
      const related = await api.get<RelatedOrder[]>(
        relatedPath(args.source, args.id),
        { signal }
      );
      return { key: args.key, related };
    } catch (failure) {
      return rejectWithValue({
        key: args.key,
        message: getErrorMessage(failure, args.errorFallback)
      });
    }
  }
);

interface SearchArgs extends RequestArgs {
  pageNumber: number;
  query: string;
}

export const searchRelatedOrders = createAsyncThunk(
  'relatedOrders/search',
  async (args: SearchArgs, { signal, rejectWithValue }) => {
    const fromPO = args.source === 'purchaseOrder';
    const query = args.query.trim();
    const criteria: SearchCriteria = {
      pageNum: fromPO ? 0 : args.pageNumber,
      pageSize: fromPO ? 10 : 25,
      ...(fromPO && { direction: 'DESC' }),
      filterFields: query
        ? [
            {
              field: fromPO ? 'title' : 'name',
              operation: 'cn',
              value: query,
              ...(fromPO && {
                alternatives: [
                  { field: 'customId', operation: 'cn', value: query }
                ]
              })
            }
          ]
        : []
    };
    try {
      if (fromPO) {
        const page = await api.post<Page<WorkOrder>>(
          'work-orders/search',
          criteria,
          { signal }
        );
        return { key: args.key, results: page.content, lastPage: page.last };
      }
      const page = await api.post<Page<PurchaseOrder>>(
        'purchase-orders/search',
        criteria,
        { signal }
      );
      return { key: args.key, results: page.content, lastPage: page.last };
    } catch (failure) {
      return rejectWithValue({
        key: args.key,
        message: getErrorMessage(failure, args.errorFallback)
      });
    }
  }
);

interface LinkArgs extends RequestArgs {
  targets: number[];
}

export const saveRelatedOrders = createAsyncThunk(
  'relatedOrders/save',
  async (args: LinkArgs) => {
    const failed: number[] = [];
    let reason = '';
    for (const target of args.targets) {
      try {
        await api.put(linkPath(args.source, args.id, target), { raw: true });
      } catch (failure) {
        failed.push(target);
        if (!reason) reason = getErrorMessage(failure, args.errorFallback);
      }
    }
    return { key: args.key, failed, reason, saved: args.targets.length - failed.length };
  }
);

interface UnlinkArgs extends RequestArgs {
  target: number;
}

export const unlinkRelatedOrder = createAsyncThunk(
  'relatedOrders/unlink',
  async (args: UnlinkArgs) => {
    await api.deletes(linkPath(args.source, args.id, args.target), { raw: true });
    return { key: args.key };
  }
);

const slice = createSlice({
  name: 'relatedOrders',
  initialState,
  reducers: {
    clearRelatedOrders(state, action: PayloadAction<string>) {
      delete state.byKey[action.payload];
    },
    prepareRelatedSearch(state, action: PayloadAction<string>) {
      const current = entry(state, action.payload);
      current.results = null;
      current.searchError = '';
      current.searchRequestId = null;
      current.searching = true;
    },
    clearRelatedSearch(state, action: PayloadAction<string>) {
      const current = state.byKey[action.payload];
      if (!current) return;
      current.results = null;
      current.lastPage = true;
      current.searchError = '';
      current.searchRequestId = null;
      current.searching = false;
    }
  },
  extraReducers: (builder) => {
    builder.addCase(revertAll, () => initialState);
    builder.addCase(loadRelatedOrders.pending, (state, action) => {
      const current = entry(state, action.meta.arg.key);
      current.loadRequestId = action.meta.requestId;
      current.loading = true;
      current.error = '';
    });
    builder.addCase(loadRelatedOrders.fulfilled, (state, action) => {
      const current = state.byKey[action.payload.key];
      if (!current || current.loadRequestId !== action.meta.requestId) return;
      current.related = action.payload.related;
      current.loading = false;
    });
    builder.addCase(loadRelatedOrders.rejected, (state, action) => {
      const current = state.byKey[action.meta.arg.key];
      if (!current || current.loadRequestId !== action.meta.requestId) return;
      current.loading = false;
      if (!action.meta.aborted) {
        current.error = (action.payload as { message: string })?.message ?? action.meta.arg.errorFallback;
      }
    });
    builder.addCase(searchRelatedOrders.pending, (state, action) => {
      const current = entry(state, action.meta.arg.key);
      current.searchRequestId = action.meta.requestId;
      current.searching = true;
      current.results = null;
      current.searchError = '';
    });
    builder.addCase(searchRelatedOrders.fulfilled, (state, action) => {
      const current = state.byKey[action.payload.key];
      if (!current || current.searchRequestId !== action.meta.requestId) return;
      current.results = action.payload.results;
      current.lastPage = action.payload.lastPage;
      current.searching = false;
    });
    builder.addCase(searchRelatedOrders.rejected, (state, action) => {
      const current = state.byKey[action.meta.arg.key];
      if (!current || current.searchRequestId !== action.meta.requestId) return;
      current.searching = false;
      if (!action.meta.aborted) {
        current.searchError = (action.payload as { message: string })?.message ?? action.meta.arg.errorFallback;
      }
    });
    builder.addCase(saveRelatedOrders.pending, (state, action) => {
      entry(state, action.meta.arg.key).busy = true;
    });
    builder.addCase(saveRelatedOrders.fulfilled, (state, action) => {
      const current = state.byKey[action.payload.key];
      if (current) current.busy = false;
    });
    builder.addCase(saveRelatedOrders.rejected, (state, action) => {
      const current = state.byKey[action.meta.arg.key];
      if (current) current.busy = false;
    });
    builder.addCase(unlinkRelatedOrder.pending, (state, action) => {
      entry(state, action.meta.arg.key).busy = true;
    });
    builder.addCase(unlinkRelatedOrder.fulfilled, (state, action) => {
      const current = state.byKey[action.payload.key];
      if (current) current.busy = false;
    });
    builder.addCase(unlinkRelatedOrder.rejected, (state, action) => {
      const current = state.byKey[action.meta.arg.key];
      if (current) current.busy = false;
    });
  }
});

export const { clearRelatedOrders, prepareRelatedSearch, clearRelatedSearch } = slice.actions;
export const reducer = slice.reducer;
