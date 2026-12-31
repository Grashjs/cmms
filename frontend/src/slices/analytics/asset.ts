import { loadAnalyticsReport, ReportRequest, reportScope } from './reportRequest';
import type { PayloadAction } from '@reduxjs/toolkit';
import { createSlice } from '@reduxjs/toolkit';
import type { AppThunk } from 'src/store';
import api from '../../utils/api';
import {
  AssetOverview,
  AssetOverviewStats,
  AssetsCost,
  DowntimesAndCostsByAsset,
  DowntimesByAsset,
  DowntimesByDate,
  DowntimesMeantimeByDate,
  Meantimes, MTBFByAsset,
  RepairTimeByAsset,
  TimeCostByAsset
} from '../../models/owns/analytics/asset';
import { revertAll } from 'src/utils/redux';

const basePath = 'analytics/assets';

const companyQuery = (companyId?: number) => companyId ? `?companyId=${companyId}` : '';

interface AssetStatstate {
  reportRequests: Record<string, ReportRequest>;
  overview: AssetOverviewStats;
  completeTimeCostByAsset: TimeCostByAsset[];
  downtimesByAsset: DowntimesByAsset[];
  assetsCosts: AssetsCost;
  downtimesAndCostsByAsset: DowntimesAndCostsByAsset[];
  downtimesByDate: DowntimesByDate[];
  downtimesMeantimeByDate: DowntimesMeantimeByDate[];
  meantimes: Meantimes;
  repairTimeByAsset: RepairTimeByAsset[];
  assetDetailsOverview: AssetOverview;
  mtbfByAsset: MTBFByAsset[];
  loading: Omit<Record<keyof AssetStatstate, boolean>, 'loading' | 'reportRequests'>;
}

type Operation = keyof AssetStatstate['loading'];

const initialState: AssetStatstate = {
  reportRequests: {},
  completeTimeCostByAsset: [],
  overview: {
    downtime: 0,
    availability: 100,
    downtimeEvents: 0
  },
  downtimesByAsset: [],
  assetsCosts: {
    rav: 0,
    totalWOCosts: 0,
    totalAcquisitionCost: 0
  },
  downtimesAndCostsByAsset: [],
  downtimesByDate: [],
  downtimesMeantimeByDate: [],
  meantimes: { betweenDowntimes: 0, betweenMaintenances: 0 },
  repairTimeByAsset: [],
  assetDetailsOverview: {
    mtbf: 0,
    mttr: 0,
    downtime: 0,
    uptime: 0,
    totalCost: 0
  },
  mtbfByAsset: [],
  loading: {
    completeTimeCostByAsset: false,
    overview: false,
    downtimesByAsset: false,
    assetsCosts: false,
    downtimesAndCostsByAsset: false,
    downtimesByDate: false,
    downtimesMeantimeByDate: false,
    meantimes: false,
    repairTimeByAsset: false,
    assetDetailsOverview: false,
    mtbfByAsset: false
  }
};

const slice = createSlice({
  name: 'assetAnalytics',
  initialState,
  extraReducers: (builder) => builder.addCase(revertAll, () => initialState),
  reducers: {
    trackReport(state, action: PayloadAction<{ operation: Operation; request: ReportRequest }>) {
      const { operation, request } = action.payload;
      state.reportRequests[operation] = request;
      state.loading[operation] = request.status === 'loading';
    },
    getWOTimeCostByAsset(
      state: AssetStatstate,
      action: PayloadAction<{ stats: TimeCostByAsset[] }>
    ) {
      const { stats } = action.payload;
      state.completeTimeCostByAsset = stats;
    },
    getOverview(
      state: AssetStatstate,
      action: PayloadAction<{ stats: AssetOverviewStats }>
    ) {
      const { stats } = action.payload;
      state.overview = stats;
    },
    getAssetsCosts(
      state: AssetStatstate,
      action: PayloadAction<{ stats: AssetsCost }>
    ) {
      const { stats } = action.payload;
      state.assetsCosts = stats;
    },
    getMeantimes(
      state: AssetStatstate,
      action: PayloadAction<{ stats: Meantimes }>
    ) {
      const { stats } = action.payload;
      state.meantimes = stats;
    },
    getDowntimesByAsset(
      state: AssetStatstate,
      action: PayloadAction<{ stats: DowntimesByAsset[] }>
    ) {
      const { stats } = action.payload;
      state.downtimesByAsset = stats;
    },
    getMTBFByAsset(
      state: AssetStatstate,
      action: PayloadAction<{ stats: MTBFByAsset[] }>
    ) {
      const { stats } = action.payload;
      state.mtbfByAsset = stats;
    },
    getDowntimesAndCostsByAsset(
      state: AssetStatstate,
      action: PayloadAction<{ stats: DowntimesAndCostsByAsset[] }>
    ) {
      const { stats } = action.payload;
      state.downtimesAndCostsByAsset = stats;
    },
    getDowntimesByDate(
      state: AssetStatstate,
      action: PayloadAction<{ stats: DowntimesByDate[] }>
    ) {
      const { stats } = action.payload;
      state.downtimesByDate = stats;
    },
    getDowntimesMeantimeByDate(
      state: AssetStatstate,
      action: PayloadAction<{ stats: DowntimesMeantimeByDate[] }>
    ) {
      const { stats } = action.payload;
      state.downtimesMeantimeByDate = stats;
    },
    getRepairTimeByAsset(
      state: AssetStatstate,
      action: PayloadAction<{ stats: RepairTimeByAsset[] }>
    ) {
      const { stats } = action.payload;
      state.repairTimeByAsset = stats;
    },
    getAssetDetailsOverview(
      state: AssetStatstate,
      action: PayloadAction<{ stats: AssetOverview }>
    ) {
      const { stats } = action.payload;
      state.assetDetailsOverview = stats;
    },
    setLoading(
      state: AssetStatstate,
      action: PayloadAction<{ loading: boolean; operation: Operation }>
    ) {
      const { loading, operation } = action.payload;
      state.loading[operation] = loading;
    }
  }
});

export const reducer = slice.reducer;

export const getWOTimeCostByAsset = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.completeTimeCostByAsset,
    (request) => dispatch(slice.actions.trackReport({ operation: 'completeTimeCostByAsset', request })),
    () => api.post<TimeCostByAsset[]>(`${basePath}/time-cost${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getWOTimeCostByAsset({ stats }))
  );
};
export const getAssetOverview = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.overview,
    (request) => dispatch(slice.actions.trackReport({ operation: 'overview', request })),
    () => api.post<AssetOverviewStats>(`${basePath}/overview${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getOverview({ stats }))
  );
};
export const getAssetDetailsOverview = (id: number, start: Date, end: Date, companyId?: number): AppThunk => async (dispatch) => {
  dispatch(
    slice.actions.setLoading({
      operation: 'assetDetailsOverview',
      loading: true
    })
  );
  const stats = await api.post<AssetOverview>(`${basePath}/${id}/overview${companyQuery(companyId)}`, { start, end });
  dispatch(slice.actions.getAssetDetailsOverview({ stats }));
  dispatch(
    slice.actions.setLoading({
      operation: 'assetDetailsOverview',
      loading: false
    })
  );
};
export const getAssetsCosts = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.assetsCosts,
    (request) => dispatch(slice.actions.trackReport({ operation: 'assetsCosts', request })),
    () => api.post<AssetsCost>(`${basePath}/costs/overview${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getAssetsCosts({ stats }))
  );
};
export const getMeantimes = (companyId?: number): AppThunk => async (dispatch) => {
  dispatch(
    slice.actions.setLoading({
      operation: 'meantimes',
      loading: true
    })
  );
  const stats = await api.get<Meantimes>(`${basePath}/meantimes${companyQuery(companyId)}`);
  dispatch(slice.actions.getMeantimes({ stats }));
  dispatch(
    slice.actions.setLoading({
      operation: 'meantimes',
      loading: false
    })
  );
};
export const getDowntimesByAsset = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.downtimesByAsset,
    (request) => dispatch(slice.actions.trackReport({ operation: 'downtimesByAsset', request })),
    () => api.post<DowntimesByAsset[]>(`${basePath}/downtimes${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getDowntimesByAsset({ stats }))
  );
};
export const getMTBFByAsset = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.mtbfByAsset,
    (request) => dispatch(slice.actions.trackReport({ operation: 'mtbfByAsset', request })),
    () => api.post<MTBFByAsset[]>(`${basePath}/mtbf${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getMTBFByAsset({ stats }))
  );
};
export const getDowntimesAndCostsByAsset = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.downtimesAndCostsByAsset,
    (request) => dispatch(slice.actions.trackReport({ operation: 'downtimesAndCostsByAsset', request })),
    () => api.post<DowntimesAndCostsByAsset[]>(
      `${basePath}/downtimes/costs${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getDowntimesAndCostsByAsset({ stats }))
  );
};
export const getDowntimesByDate = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.downtimesByDate,
    (request) => dispatch(slice.actions.trackReport({ operation: 'downtimesByDate', request })),
    () => api.post<DowntimesByDate[]>(
      `${basePath}/downtimes/costs/date${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getDowntimesByDate({ stats }))
  );
};
export const getDowntimesMeantimeByDate = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.downtimesMeantimeByDate,
    (request) => dispatch(slice.actions.trackReport({ operation: 'downtimesMeantimeByDate', request })),
    () => api.post<DowntimesMeantimeByDate[]>(
      `${basePath}/downtimes/meantime/date${companyQuery(companyId)}`, { start, end }
    ),
    (stats) => dispatch(slice.actions.getDowntimesMeantimeByDate({ stats }))
  );
};
export const getRepairTimeByAsset = (start: Date, end: Date, companyId?: number): AppThunk => async (dispatch, getState) => {
  await loadAnalyticsReport(
    reportScope(start, end, companyId),
    () => getState().assetAnalytics.reportRequests.repairTimeByAsset,
    (request) => dispatch(slice.actions.trackReport({ operation: 'repairTimeByAsset', request })),
    () => api.post<RepairTimeByAsset[]>(`${basePath}/repair-times${companyQuery(companyId)}`, { start, end }),
    (stats) => dispatch(slice.actions.getRepairTimeByAsset({ stats }))
  );
};
export default slice;
