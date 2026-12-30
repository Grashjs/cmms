import { loadAnalyticsReport, ReportRequest, reportScope } from './reportRequest';
import type { PayloadAction } from '@reduxjs/toolkit';
import { createSlice } from '@reduxjs/toolkit';
import type { AppThunk } from 'src/store';
import api from '../../utils/api';
import {
  PartConsumptionByCategory, PartConsumptionByWOCategory, PartConsumptionsByAsset,
  PartConsumptionsByDate, PartConsumptionsByPart,
  PartStats
} from '../../models/owns/analytics/part';
import { revertAll } from 'src/utils/redux';

const basePath = 'analytics/parts';

const companyQuery = (companyId?: number) => companyId ? `?companyId=${companyId}` : '';

interface PartStatstate {
  reportRequests: Record<string, ReportRequest>;
  consumptionsOverview: PartStats;
  partConsumptionsByDate: PartConsumptionsByDate[];
  partConsumptionsByCategory: PartConsumptionByCategory[];
  partConsumptionsByAsset: PartConsumptionsByAsset[];
  partConsumptionsByPart: PartConsumptionsByPart[];
  partConsumptionByWOCategory: PartConsumptionByWOCategory[];
  loading: Omit<Record<keyof PartStatstate, boolean>, 'loading' | 'reportRequests'>;
}

type Operation = keyof PartStatstate['loading'];

const initialState: PartStatstate = {
  reportRequests: {},
  consumptionsOverview: {
    totalConsumptionCost: 0,
    consumedCount: 0
  },
  partConsumptionsByDate: [],
  partConsumptionsByAsset: [],
  partConsumptionsByPart: [],
  partConsumptionsByCategory: [],
  partConsumptionByWOCategory: [],
  loading: {
    consumptionsOverview: false,
    partConsumptionsByDate: false,
    partConsumptionsByAsset: false,
    partConsumptionsByPart: false,
    partConsumptionsByCategory: false,
    partConsumptionByWOCategory: false
  }
};

const slice = createSlice({
  name: 'overviewStats',
  initialState,
  extraReducers: (builder) => builder.addCase(revertAll, () => initialState),
  reducers: {
    trackReport(state, action: PayloadAction<{ operation: Operation; request: ReportRequest }>) {
      const { operation, request } = action.payload;
      state.reportRequests[operation] = request;
      state.loading[operation] = request.status === 'loading';
    },
    getOverview(
      state: PartStatstate,
      action: PayloadAction<{ stats: PartStats }>
    ) {
      const { stats } = action.payload;
      state.consumptionsOverview = stats;
    },
    getPartConsumptionsByDate(
      state: PartStatstate,
      action: PayloadAction<{ stats: PartConsumptionsByDate[] }>
    ) {
      const { stats } = action.payload;
      state.partConsumptionsByDate = stats;
    },
    getPartConsumptionsByAsset(
      state: PartStatstate,
      action: PayloadAction<{ stats: PartConsumptionsByAsset[] }>
    ) {
      const { stats } = action.payload;
      state.partConsumptionsByAsset = stats;
    },
    getPartConsumptionsByPart(
      state: PartStatstate,
      action: PayloadAction<{ stats: PartConsumptionsByPart[] }>
    ) {
      const { stats } = action.payload;
      state.partConsumptionsByPart = stats;
    },
    getPartConsumptionsByCategory(
      state: PartStatstate,
      action: PayloadAction<{ stats: PartConsumptionByCategory[] }>
    ) {
      const { stats } = action.payload;
      state.partConsumptionsByCategory = stats;
    },
    getPartConsumptionsByWOCategory(
      state: PartStatstate,
      action: PayloadAction<{ stats: PartConsumptionByWOCategory[] }>
    ) {
      const { stats } = action.payload;
      state.partConsumptionByWOCategory = stats;
    },
    setLoading(
      state: PartStatstate,
      action: PayloadAction<{ loading: boolean; operation: Operation }>
    ) {
      const { loading, operation } = action.payload;
      state.loading[operation] = loading;
    }
  }
});

export const reducer = slice.reducer;

export const getPartConsumptionOverview = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().partAnalytics.reportRequests.consumptionsOverview,
    (request) => dispatch(slice.actions.trackReport({ operation: 'consumptionsOverview', request })),
    () => api.post<PartStats>(`${basePath}/consumptions/overview${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getOverview({ stats }))
  );
};
export const getPartConsumptionsByDate = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().partAnalytics.reportRequests.partConsumptionsByDate,
    (request) => dispatch(slice.actions.trackReport({ operation: 'partConsumptionsByDate', request })),
    () => api.post<PartConsumptionsByDate[]>(
      `${basePath}/consumptions/date${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getPartConsumptionsByDate({ stats }))
  );
};

export const getPartConsumptionsByAsset = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().partAnalytics.reportRequests.partConsumptionsByAsset,
    (request) => dispatch(slice.actions.trackReport({ operation: 'partConsumptionsByAsset', request })),
    () => api.post<PartConsumptionsByAsset[]>(`${basePath}/consumptions/assets${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getPartConsumptionsByAsset({ stats }))
  );
};

export const getPartConsumptionsByPart = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().partAnalytics.reportRequests.partConsumptionsByPart,
    (request) => dispatch(slice.actions.trackReport({ operation: 'partConsumptionsByPart', request })),
    () => api.post<PartConsumptionsByPart[]>(`${basePath}/consumptions/pareto${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getPartConsumptionsByPart({ stats }))
  );
};

export const getPartConsumptionsByPartCategory = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().partAnalytics.reportRequests.partConsumptionsByCategory,
    (request) => dispatch(slice.actions.trackReport({ operation: 'partConsumptionsByCategory', request })),
    () => api.post<PartConsumptionByCategory[]>(`${basePath}/consumptions/parts-category${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getPartConsumptionsByCategory({ stats }))
  );
};
export const getPartConsumptionsByWOCategory = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().partAnalytics.reportRequests.partConsumptionByWOCategory,
    (request) => dispatch(slice.actions.trackReport({ operation: 'partConsumptionByWOCategory', request })),
    () => api.post<PartConsumptionByWOCategory[]>(`${basePath}/consumptions/work-order-category${companyQuery(companyId)}`, {
    start,
    end
  }),
    (stats) => dispatch(slice.actions.getPartConsumptionsByWOCategory({ stats }))
  );
};


export default slice;
