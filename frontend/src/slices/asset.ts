import type { PayloadAction } from '@reduxjs/toolkit';
import { createSlice, nanoid } from '@reduxjs/toolkit';
import { initialListRequest, ListRequestState, listFailure } from 'src/models/listRequest';
import type { AppThunk } from 'src/store';
import { AssetDTO, AssetMiniDTO, AssetRow } from '../models/owns/asset';
import api, { authHeader } from '../utils/api';
import WorkOrder from '../models/owns/workOrder';
import {
  getInitialPage,
  Page,
  Pageable,
  pageableToQueryParams,
  SearchCriteria
} from 'src/models/owns/page';
import { revertAll } from 'src/utils/redux';
import {
  cancellableFetch,
} from 'src/utils/cancellableRequest';

const basePath = 'assets';
interface AssetState {
  assets: Page<AssetDTO>;
  assetsHierarchy: AssetRow[];
  assetInfos: { [key: number]: { asset?: AssetDTO; workOrders: WorkOrder[] } };
  assetsByLocation: { [key: number]: AssetDTO[] };
  assetsByPart: { [key: number]: AssetDTO[] };
  assetsMini: AssetMiniDTO[];
  loadingGet: boolean;
  loadingHierarchy: boolean;
  listRequest: ListRequestState;
  hierarchyRequests: Record<number, ListRequestState>;
  childrenPages: { [key: number]: Page<AssetDTO> };
}

const initialState: AssetState = {
  assets: getInitialPage<AssetDTO>(),
  assetsHierarchy: [],
  assetInfos: {},
  assetsByLocation: {},
  assetsByPart: {},
  assetsMini: [],
  loadingGet: false,
  loadingHierarchy: false,
  listRequest: initialListRequest,
  hierarchyRequests: {},
  childrenPages: {}
};

const slice = createSlice({
  name: 'assets',
  initialState,
  extraReducers: (builder) => builder.addCase(revertAll, () => initialState),
  reducers: {
    setListRequest(state: AssetState, action: PayloadAction<ListRequestState>) {
      state.listRequest = action.payload;
    },
    setHierarchyRequest(state: AssetState, action: PayloadAction<{ parentId: number; request: ListRequestState }>) {
      const { parentId, request } = action.payload;
      state.hierarchyRequests[parentId] = request;
      state.loadingHierarchy = Object.values(state.hierarchyRequests).some(
        ({ status }) => status === 'loading'
      );
    },
    getAssets(
      state: AssetState,
      action: PayloadAction<{ assets: Page<AssetDTO> }>
    ) {
      const { assets } = action.payload;
      state.assets = assets;
    },
    getAssetsMini(
      state: AssetState,
      action: PayloadAction<{ assets: AssetMiniDTO[] }>
    ) {
      const { assets } = action.payload;
      state.assetsMini = assets;
    },
    addAsset(state: AssetState, action: PayloadAction<{ asset: AssetDTO }>) {
      const { asset } = action.payload;
      state.assets.content = [...state.assets.content, asset];
    },
    editAsset(state: AssetState, action: PayloadAction<{ asset: AssetDTO }>) {
      const { asset } = action.payload;
      if (state.assetInfos[asset.id]) {
        state.assetInfos[asset.id].asset = asset;
      } else state.assetInfos[asset.id] = { asset, workOrders: [] };
    },
    deleteAsset(state: AssetState, action: PayloadAction<{ id: number }>) {
      const { id } = action.payload;
      const assetIndex = state.assets.content.findIndex(
        (asset) => asset.id === id
      );
      state.assets.content.splice(assetIndex, 1);
    },
    setLoadingGet(
      state: AssetState,
      action: PayloadAction<{ loading: boolean }>
    ) {
      const { loading } = action.payload;
      state.loadingGet = loading;
    },
    getAssetChildren(
      state: AssetState,
      action: PayloadAction<{ assets: AssetRow[]; id: number }>
    ) {
      const { assets, id } = action.payload;
      const parent = state.assetsHierarchy.findIndex(
        (asset) => asset.id === id
      );
      if (parent !== -1) state.assetsHierarchy[parent].childrenFetched = true;

      state.assetsHierarchy = assets.reduce((acc, asset) => {
        //check if asset already exists in state
        const assetInState = state.assetsHierarchy.findIndex(
          (asset1) => asset1.id === asset.id
        );
        //not found
        if (assetInState === -1) return [...acc, asset];
        //found
        acc[assetInState] = asset;
        return acc;
      }, state.assetsHierarchy);
    },
    getAssetChildrenPaginated(
      state: AssetState,
      action: PayloadAction<{ assets: Page<AssetDTO>; id: number; resetChildren?: boolean }>
    ) {
      const { assets, id, resetChildren } = action.payload;
      if (id === 0 && resetChildren) {
        state.assetsHierarchy = [];
        state.childrenPages = {};
        state.hierarchyRequests = { 0: state.hierarchyRequests[0] };
      } else if (id === 0) {
        state.assetsHierarchy = state.assetsHierarchy.filter((asset) => asset.parentAsset);
      }
      const parent = state.assetsHierarchy.findIndex(
        (asset) => asset.id === id
      );
      if (parent !== -1) state.assetsHierarchy[parent].childrenFetched = true;

      state.assetsHierarchy = assets.content.reduce((acc, asset) => {
        const assetInState = state.assetsHierarchy.findIndex(
          (asset1) => asset1.id === asset.id
        );
        if (assetInState === -1) return [...acc, asset];
        acc[assetInState] = asset;
        return acc;
      }, state.assetsHierarchy);

      state.childrenPages[id] = assets;
    },
    getAssetDetails(
      state: AssetState,
      action: PayloadAction<{ asset: AssetDTO; id: number }>
    ) {
      const { asset, id } = action.payload;
      if (state.assetInfos[id]) {
        state.assetInfos[id] = { ...state.assetInfos[id], asset };
      } else state.assetInfos[id] = { asset, workOrders: [] };
    },
    getAssetWorkOrders(
      state: AssetState,
      action: PayloadAction<{ workOrders: WorkOrder[]; id: number }>
    ) {
      const { workOrders, id } = action.payload;
      if (state.assetInfos[id]) {
        state.assetInfos[id] = { ...state.assetInfos[id], workOrders };
      } else state.assetInfos[id] = { workOrders };
    },
    getAssetsByLocation(
      state: AssetState,
      action: PayloadAction<{ assets: AssetDTO[]; id: number }>
    ) {
      const { assets, id } = action.payload;
      state.assetsByLocation[id] = assets;
    },
    getAssetsByPart(
      state: AssetState,
      action: PayloadAction<{ assets: AssetDTO[]; id: number }>
    ) {
      const { assets, id } = action.payload;
      state.assetsByPart[id] = assets;
    },
    resetHierarchy(state: AssetState, action: PayloadAction<{}>) {
      state.assetsHierarchy = [];
    }
  }
});

export const reducer = slice.reducer;

export const getAssets =
  (criteria: SearchCriteria): AppThunk =>
  async (dispatch, getState) => {
    const requestId = nanoid();
    const isCurrent = () => getState().assets.listRequest.requestId === requestId;
    dispatch(slice.actions.setListRequest({ status: 'loading', requestId }));
    try {
      await cancellableFetch(
      dispatch,
      'getAssets',
      (signal) => api.post<Page<AssetDTO>>(`${basePath}/search`, criteria, { signal }),
      (assets) => {
        if (!isCurrent()) return;
        dispatch(slice.actions.getAssets({ assets }));
        dispatch(slice.actions.setListRequest({ status: 'ready' }));
      });
    } catch (error) {
      if (isCurrent()) dispatch(slice.actions.setListRequest({ status: listFailure(error) }));
    }
  };
export const getAssetsMini =
  (locationId?: number): AppThunk =>
  async (dispatch) => {
    await cancellableFetch(
      dispatch,
      'getAssetsMini',
      (signal) => api.get<AssetMiniDTO[]>(`${basePath}/mini?locationId=${locationId ?? ''}`, { signal }),
      (assets) => dispatch(slice.actions.getAssetsMini({ assets })),
      (loading) => dispatch(slice.actions.setLoadingGet({ loading }))
    );
  };

export const getPublicAssetsMini =
  (portalUUID: string, locationId?: number): AppThunk =>
  async (dispatch) => {
    try {
      dispatch(slice.actions.setLoadingGet({ loading: true }));
      const assets = await api.get<AssetMiniDTO[]>(
        `${basePath}/public/mini/${portalUUID}?locationId=${locationId ?? ''}`,
        { headers: authHeader(true) }
      );
      dispatch(slice.actions.getAssetsMini({ assets }));
    } finally {
      dispatch(slice.actions.setLoadingGet({ loading: false }));
    }
  };
export const addAsset =
  (asset): AppThunk =>
  async (dispatch) => {
    const assetResponse = await api.post<AssetDTO>(basePath, asset);
    dispatch(slice.actions.addAsset({ asset: assetResponse }));
    return assetResponse;
  };
export const editAsset =
  (id: number, asset: Partial<AssetDTO>): AppThunk =>
  async (dispatch) => {
    const assetResponse = await api.patch<AssetDTO>(`${basePath}/${id}`, asset);
    dispatch(slice.actions.editAsset({ asset: assetResponse }));
  };
export const getSingleAsset =
  (id: number): AppThunk =>
  async (dispatch) => {
    const assetResponse = await api.get<AssetDTO>(`${basePath}/${id}`);
    dispatch(slice.actions.editAsset({ asset: assetResponse }));
  };
export const deleteAsset =
  (id: number): AppThunk =>
  async (dispatch) => {
    const assetResponse = await api.deletes<{ success: boolean }>(
      `${basePath}/${id}`
    );
    const { success } = assetResponse;
    if (success) {
      dispatch(slice.actions.deleteAsset({ id }));
    }
  };

export const getAssetChildren =
  (id: number, pageable: Pageable, resetChildren = false): AppThunk =>
  async (dispatch, getState) => {
    const requestId = nanoid();
    const isCurrent = () =>
      getState().assets.hierarchyRequests[id]?.requestId === requestId;
    const setRequest = (request: ListRequestState) =>
      dispatch(slice.actions.setHierarchyRequest({ parentId: id, request }));
    setRequest({ status: 'loading', requestId });
    let loaded = false;
    try {
      await cancellableFetch(
        dispatch,
        `getAssetChildren:${id}`,
        (signal) => api.get<Page<AssetDTO>>(
          `${basePath}/children/${id}/paginated?${pageableToQueryParams(pageable)}`, { signal }
        ),
        (assets) => {
          if (!isCurrent()) return;
          dispatch(slice.actions.getAssetChildrenPaginated({ id, assets, resetChildren }));
          setRequest({ status: 'ready' });
          loaded = true;
        }
      );
      return loaded;
    } catch (error) {
      if (isCurrent()) setRequest({ status: listFailure(error) });
      return false;
    }
  };

export const getAssetDetails =
  (id: number): AppThunk =>
  async (dispatch) => {
    try {
      dispatch(slice.actions.setLoadingGet({ loading: true }));
      const asset = await api.get<AssetDTO>(`${basePath}/${id}`);
      dispatch(
        slice.actions.getAssetDetails({
          id,
          asset
        })
      );
    } finally {
      dispatch(slice.actions.setLoadingGet({ loading: false }));
    }
  };
export const getAssetWorkOrders =
  (id: number): AppThunk =>
  async (dispatch) => {
    try {
      dispatch(slice.actions.setLoadingGet({ loading: true }));
      const workOrders = await api.get<WorkOrder[]>(`work-orders/asset/${id}`);
      dispatch(
        slice.actions.getAssetWorkOrders({
          id,
          workOrders
        })
      );
    } finally {
      dispatch(slice.actions.setLoadingGet({ loading: false }));
    }
  };

export const getAssetsByLocation =
  (id: number): AppThunk =>
  async (dispatch) => {
    const assets = await api.get<AssetDTO[]>(`${basePath}/location/${id}`);
    dispatch(
      slice.actions.getAssetsByLocation({
        id,
        assets
      })
    );
  };

export const getAssetsByPart =
  (id: number): AppThunk =>
  async (dispatch) => {
    const assets = await api.get<AssetDTO[]>(`${basePath}/part/${id}`);
    dispatch(
      slice.actions.getAssetsByPart({
        id,
        assets
      })
    );
  };

export const resetAssetsHierarchy =
  (callApi: boolean): AppThunk =>
  async (dispatch) => {
    dispatch(slice.actions.resetHierarchy({}));
    if (callApi) dispatch(getAssetChildren(0, { page: 0, size: 10 }));
  };
export default slice;
