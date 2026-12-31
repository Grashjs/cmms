import { loadAnalyticsReport, ReportRequest, reportScope } from './reportRequest';
import type { PayloadAction } from '@reduxjs/toolkit';
import { createSlice } from '@reduxjs/toolkit';
import type { AppThunk } from 'src/store';
import api from '../../utils/api';
import {
  IncompleteWOByAsset,
  IncompleteWOByUser,
  IncompleteWoStats,
  WOCostByDate,
  WOCostsAndTime,
  WOCountsByCategory,
  WOCountsByUser,
  WOCountsByWeek,
  WOHours,
  WoOverviewStats,
  WOStatsByPriority,
  WOStatsByStatus, WOStatusesByDate,
  WOTimeByWeek
} from '../../models/owns/analytics/workOrder';
import { revertAll } from 'src/utils/redux';
import { createCancellableRequest } from 'src/utils/cancellableRequest';

const basePath = 'analytics/work-orders';

const companyQuery = (companyId?: number) => companyId ? `?companyId=${companyId}` : '';

interface WOStatstate {
  reportRequests: Record<string, ReportRequest>;
  overview: WoOverviewStats;
  incompleteOverview: IncompleteWoStats;
  incompleteByPriority: WOStatsByPriority;
  incompleteByStatus: WOStatsByStatus;
  incompleteByAsset: IncompleteWOByAsset[];
  incompleteByUser: IncompleteWOByUser[];
  completeByPrimaryUser: WOCountsByUser[];
  completeByCompletedBy: WOCountsByUser[];
  completeByCategory: WOCountsByCategory[];
  completeByPriority: { [key: string]: number };
  completeByWeek: WOCountsByWeek[];
  completeTimesByWeek: WOTimeByWeek[];
  completeCosts: WOCostsAndTime;
  completeCostsByDate: WOCostByDate[];
  statusesByDate: WOStatusesByDate[];
  hours: WOHours;
  loading: Omit<Record<keyof WOStatstate, boolean>, 'loading' | 'reportRequests'>;
}

type Operation = keyof WOStatstate['loading'];

const initialState: WOStatstate = {
  reportRequests: {},
  overview: {
    total: 0,
    complete: 0,
    compliant: 0,
    avgCycleTime: 0,
    mtta: 0
  },
  completeCosts: {
    total: 0,
    average: 0,
    additionalCost: 0,
    laborCost: 0,
    partCost: 0,
    laborTime: 0
  },
  incompleteByPriority: {
    none: {
      count: 0,
      estimatedHours: 0
    },
    high: {
      count: 0,
      estimatedHours: 0
    },
    medium: {
      count: 0,
      estimatedHours: 0
    },
    low: {
      count: 0,
      estimatedHours: 0
    }
  },
  incompleteByStatus: {
    complete: 0,
    inProgress: 0,
    onHold: 0,
    open: 0
  },
  hours: {
    estimated: 0,
    actual: 0
  },
  incompleteOverview: {
    total: 0,
    averageAge: 0
  },
  completeByPrimaryUser: [],
  completeByCompletedBy: [],
  completeByCategory: [],
  completeByPriority: {},
  completeByWeek: [],
  completeTimesByWeek: [],
  incompleteByAsset: [],
  incompleteByUser: [],
  completeCostsByDate: [],
  statusesByDate: [],
  loading: {
    overview: false,
    incompleteByPriority: false,
    incompleteByStatus: false,
    completeByPrimaryUser: false,
    completeByCompletedBy: false,
    completeByCategory: false,
    completeByPriority: false,
    completeCosts: false,
    completeByWeek: false,
    hours: false,
    completeTimesByWeek: false,
    incompleteOverview: false,
    incompleteByAsset: false,
    incompleteByUser: false,
    completeCostsByDate: false,
    statusesByDate: false
  }
};

const slice = createSlice({
  name: 'workOrderAnalytics',
  initialState,
  extraReducers: (builder) => builder.addCase(revertAll, () => initialState),
  reducers: {
    trackReport(state, action: PayloadAction<{ operation: Operation; request: ReportRequest }>) {
      const { operation, request } = action.payload;
      state.reportRequests[operation] = request;
      state.loading[operation] = request.status === 'loading';
    },
    getStats(
      state: WOStatstate,
      action: PayloadAction<{ overviewStats: WoOverviewStats }>
    ) {
      const { overviewStats } = action.payload;
      state.overview = overviewStats;
    },
    getIncompleteStats(
      state: WOStatstate,
      action: PayloadAction<{ overviewStats: IncompleteWoStats }>
    ) {
      const { overviewStats } = action.payload;
      state.incompleteOverview = overviewStats;
    },
    getIncompleteByPriority(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOStatsByPriority }>
    ) {
      const { stats } = action.payload;
      state.incompleteByPriority = stats;
    },
    getIncompleteByStatus(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOStatsByStatus }>
    ) {
      const { stats } = action.payload;
      state.incompleteByStatus = stats;
    },
    getIncompleteByAsset(
      state: WOStatstate,
      action: PayloadAction<{ stats: IncompleteWOByAsset[] }>
    ) {
      const { stats } = action.payload;
      state.incompleteByAsset = stats;
    },
    getIncompleteByUser(
      state: WOStatstate,
      action: PayloadAction<{ stats: IncompleteWOByUser[] }>
    ) {
      const { stats } = action.payload;
      state.incompleteByUser = stats;
    },
    getWOHours(state: WOStatstate, action: PayloadAction<{ stats: WOHours }>) {
      const { stats } = action.payload;
      state.hours = stats;
    },
    getCompleteCosts(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOCostsAndTime }>
    ) {
      const { stats } = action.payload;
      state.completeCosts = stats;
    },
    getCountsByUser(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOCountsByUser[] }>
    ) {
      const { stats } = action.payload;
      state.completeByPrimaryUser = stats;
    },
    getCountsByCompletedBy(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOCountsByUser[] }>
    ) {
      const { stats } = action.payload;
      state.completeByCompletedBy = stats;
    },
    getCompleteByPriority(
      state: WOStatstate,
      action: PayloadAction<{ stats: { [key: string]: number } }>
    ) {
      const { stats } = action.payload;
      state.completeByPriority = stats;
    },
    getCompleteByWeek(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOCountsByWeek[] }>
    ) {
      const { stats } = action.payload;
      state.completeByWeek = stats;
    },
    getCompleteCostsByDate(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOCostByDate[] }>
    ) {
      const { stats } = action.payload;
      state.completeCostsByDate = stats;
    },
    getCompleteTimesByWeek(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOTimeByWeek[] }>
    ) {
      const { stats } = action.payload;
      state.completeTimesByWeek = stats;
    },
    getCountsByCategory(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOCountsByCategory[] }>
    ) {
      const { stats } = action.payload;
      state.completeByCategory = stats;
    },
    getStatusesByDate(
      state: WOStatstate,
      action: PayloadAction<{ stats: WOStatusesByDate[] }>
    ) {
      const { stats } = action.payload;
      state.statusesByDate = stats;
    },
    setLoading(
      state: WOStatstate,
      action: PayloadAction<{ loading: boolean; operation: Operation }>
    ) {
      const { loading, operation } = action.payload;
      state.loading[operation] = loading;
    }
  }
});

export const reducer = slice.reducer;

export const getOverviewStats = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.overview,
    (request) => dispatch(slice.actions.trackReport({ operation: 'overview', request })),
    () => api.post<WoOverviewStats>(
      `${basePath}/complete/overview${companyQuery(companyId)}`, { start, end }
    ),
    (overviewStats) => dispatch(slice.actions.getStats({ overviewStats }))
  );
};
export const getIncompleteStats = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.incompleteOverview,
    (request) => dispatch(slice.actions.trackReport({ operation: 'incompleteOverview', request })),
    () => api.post<IncompleteWoStats>(
      `${basePath}/incomplete/overview${companyQuery(companyId)}`, { start, end }
    ),
    (overviewStats) => dispatch(slice.actions.getIncompleteStats({ overviewStats }))
  );
};
export const getIncompleteByPriority = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.incompleteByPriority,
    (request) => dispatch(slice.actions.trackReport({ operation: 'incompleteByPriority', request })),
    () => api.post<WOStatsByPriority>(
      `${basePath}/incomplete/priority${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getIncompleteByPriority({ stats }))
  );
};
export const getIncompleteByStatus = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.incompleteByStatus,
    (request) => dispatch(slice.actions.trackReport({ operation: 'incompleteByStatus', request })),
    () => api.post<WOStatsByStatus>(
      `${basePath}/incomplete/statuses${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getIncompleteByStatus({ stats }))
  );
};
export const getWOHours = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.hours,
    (request) => dispatch(slice.actions.trackReport({ operation: 'hours', request })),
    () => api.post<WOHours>(`${basePath}/hours${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getWOHours({ stats }))
  );
};
export const getCountsByUser = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.completeByPrimaryUser,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeByPrimaryUser', request })),
    () => api.post<WOCountsByUser[]>(
      `${basePath}/complete/counts/primaryUser${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getCountsByUser({ stats }))
  );
};

export const getCompleteByCompletedBy = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.completeByCompletedBy,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeByCompletedBy', request })),
    () => api.post<WOCountsByUser[]>(
      `${basePath}/complete/counts/completedBy${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getCountsByCompletedBy({ stats }))
  );
};
export const getCompleteByPriority = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.completeByPriority,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeByPriority', request })),
    () => api.post<{ [key: string]: number }>(
      `${basePath}/complete/counts/priority${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getCompleteByPriority({ stats }))
  );
};
export const getCompleteByCategory = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.completeByCategory,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeByCategory', request })),
    () => api.post<WOCountsByCategory[]>(
      `${basePath}/complete/counts/category${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getCountsByCategory({ stats }))
  );
};
export const getCompleteCosts = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.completeCosts,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeCosts', request })),
    () => api.post<WOCostsAndTime>(
      `${basePath}/complete/costs-time${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getCompleteCosts({ stats }))
  );
};
export const getCompleteByWeek = (companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(companyId),
    () => getState().woAnalytics.reportRequests.completeByWeek,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeByWeek', request })),
    () => api.get<WOCountsByWeek[]>(
      `${basePath}/complete/counts/week${companyQuery(companyId)}`
    ),
    (stats) => dispatch(slice.actions.getCompleteByWeek({ stats }))
  );
};
export const getCompleteTimesByWeek = (companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(companyId),
    () => getState().woAnalytics.reportRequests.completeTimesByWeek,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeTimesByWeek', request })),
    () => api.get<WOTimeByWeek[]>(`${basePath}/complete/time/week${companyQuery(companyId)}`),
    (stats) => dispatch(slice.actions.getCompleteTimesByWeek({ stats }))
  );
};
export const getIncompleteByAsset = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.incompleteByAsset,
    (request) => dispatch(slice.actions.trackReport({ operation: 'incompleteByAsset', request })),
    () => api.post<IncompleteWOByAsset[]>(
      `${basePath}/incomplete/age/assets${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getIncompleteByAsset({ stats }))
  );
};
export const getIncompleteByUser = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.incompleteByUser,
    (request) => dispatch(slice.actions.trackReport({ operation: 'incompleteByUser', request })),
    () => api.post<IncompleteWOByUser[]>(
      `${basePath}/incomplete/age/users${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getIncompleteByUser({ stats }))
  );
};
export const getCompleteCostsByDate = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.completeCostsByDate,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeCostsByDate', request })),
    () => api.post<WOCostByDate[]>(
      `${basePath}/complete/costs/date${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getCompleteCostsByDate({ stats }))
  );
};
export const getStatusesByDate = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().woAnalytics.reportRequests.statusesByDate,
    (request) => dispatch(slice.actions.trackReport({ operation: 'statusesByDate', request })),
    () => api.post<WOStatusesByDate[]>(
      `${basePath}/statuses${companyQuery(companyId)}`, { start, end },
      { signal: createCancellableRequest('getStatusesByDate').signal }
    ),
    (stats) => dispatch(slice.actions.getStatusesByDate({ stats }))
  );
};
export default slice;
