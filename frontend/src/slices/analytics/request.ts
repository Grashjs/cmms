import { loadAnalyticsReport, ReportRequest, reportScope } from './reportRequest';
import type { PayloadAction } from '@reduxjs/toolkit';
import { createSlice } from '@reduxjs/toolkit';
import type { AppThunk } from 'src/store';
import api from '../../utils/api';
import {
  CountByCategory,
  RequestsByDate, RequestsResolvedByDate,
  RequestStats,
  RequestStatsByPriority
} from '../../models/owns/analytics/request';
import { revertAll } from 'src/utils/redux';

const basePath = 'analytics/requests';

const companyQuery = (companyId?: number) => companyId ? `?companyId=${companyId}` : '';

interface RequestStatstate {
  reportRequests: Record<string, ReportRequest>;
  overview: RequestStats;
  requestsByDate: RequestsByDate[];
  requestsResolvedByDate: RequestsResolvedByDate[];
  requestsByCategory: CountByCategory[];
  requestStatsByPriority: RequestStatsByPriority;
  loading: Omit<Record<keyof RequestStatstate, boolean>, 'loading' | 'reportRequests'>;
}

type Operation = keyof RequestStatstate['loading'];

const initialState: RequestStatstate = {
  reportRequests: {},
  overview: {
    approved: 0,
    pending: 0,
    cancelled: 0,
    cycleTime: 0
  },
  requestStatsByPriority: {
    none: { count: 0 },
    low: { count: 0 },
    medium: { count: 0 },
    high: { count: 0 }
  },
  requestsByDate: [],
  requestsResolvedByDate: [],
  requestsByCategory: [],
  loading: {
    overview: false,
    requestsByDate: false,
    requestStatsByPriority: false,
    requestsResolvedByDate: false,
    requestsByCategory: false
  }
};

const slice = createSlice({
  name: 'requestAnalytics',
  initialState,
  extraReducers: (builder) => builder.addCase(revertAll, () => initialState),
  reducers: {
    trackReport(state, action: PayloadAction<{ operation: Operation; request: ReportRequest }>) {
      const { operation, request } = action.payload;
      state.reportRequests[operation] = request;
      state.loading[operation] = request.status === 'loading';
    },
    getOverview(
      state: RequestStatstate,
      action: PayloadAction<{ stats: RequestStats }>
    ) {
      const { stats } = action.payload;
      state.overview = stats;
    },
    getRequestStatsByPriority(
      state: RequestStatstate,
      action: PayloadAction<{ stats: RequestStatsByPriority }>
    ) {
      const { stats } = action.payload;
      state.requestStatsByPriority = stats;
    },
    getRequestsByDate(
      state: RequestStatstate,
      action: PayloadAction<{ stats: RequestsByDate[] }>
    ) {
      const { stats } = action.payload;
      state.requestsByDate = stats;
    },
    getRequestsResolvedByDate(
      state: RequestStatstate,
      action: PayloadAction<{ stats: RequestsResolvedByDate[] }>
    ) {
      const { stats } = action.payload;
      state.requestsResolvedByDate = stats;
    },
    getRequestsByCategory(
      state: RequestStatstate,
      action: PayloadAction<{ stats: CountByCategory[] }>
    ) {
      const { stats } = action.payload;
      state.requestsByCategory = stats;
    },
    setLoading(
      state: RequestStatstate,
      action: PayloadAction<{ loading: boolean; operation: Operation }>
    ) {
      const { loading, operation } = action.payload;
      state.loading[operation] = loading;
    }
  }
});

export const reducer = slice.reducer;

export const getRequestOverview = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().requestAnalytics.reportRequests.overview,
    (request) => dispatch(slice.actions.trackReport({ operation: 'overview', request })),
    () => api.post<RequestStats>(`${basePath}/overview${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getOverview({ stats }))
  );
};
export const getRequestStatsByPriority = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().requestAnalytics.reportRequests.requestStatsByPriority,
    (request) => dispatch(slice.actions.trackReport({ operation: 'requestStatsByPriority', request })),
    () => api.post<RequestStatsByPriority>(`${basePath}/priority${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getRequestStatsByPriority({ stats }))
  );
};

export const getRequestsByDate = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().requestAnalytics.reportRequests.requestsByDate,
    (request) => dispatch(slice.actions.trackReport({ operation: 'requestsByDate', request })),
    () => api.post<RequestsByDate[]>(
      `${basePath}/cycle-time/date${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getRequestsByDate({ stats }))
  );
};
export const getRequestsResolvedByDate = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().requestAnalytics.reportRequests.requestsResolvedByDate,
    (request) => dispatch(slice.actions.trackReport({ operation: 'requestsResolvedByDate', request })),
    () => api.post<RequestsResolvedByDate[]>(`${basePath}/received-and-resolved${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getRequestsResolvedByDate({ stats }))
  );
};

export const getRequestsByCategory = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().requestAnalytics.reportRequests.requestsByCategory,
    (request) => dispatch(slice.actions.trackReport({ operation: 'requestsByCategory', request })),
    () => api.post<CountByCategory[]>(`${basePath}/counts/category${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getRequestsByCategory({ stats }))
  );
};
export default slice;
