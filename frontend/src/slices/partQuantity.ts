import type { PayloadAction } from '@reduxjs/toolkit';
import { createSlice } from '@reduxjs/toolkit';
import Part from 'src/models/owns/part';
import type { AppThunk } from 'src/store';
import PartQuantity from '../models/owns/partQuantity';
import api from '../utils/api';
import { revertAll } from 'src/utils/redux';

const basePath = 'part-quantities';

interface PartQuantityState {
  partQuantitiesByWorkOrder: { [id: number]: PartQuantity[] };
  partQuantitiesByPurchaseOrder: { [id: number]: PartQuantity[] };
  loadingPartQuantities: { [id: number]: boolean };
  /** The load failed: the list is unknown, not empty */
  failedPartQuantities: { [id: number]: boolean };
  savingPartQuantities: { [id: number]: boolean };
}

const initialState: PartQuantityState = {
  partQuantitiesByWorkOrder: {},
  partQuantitiesByPurchaseOrder: {},
  loadingPartQuantities: {},
  failedPartQuantities: {},
  savingPartQuantities: {}
};

const slice = createSlice({
  name: 'partQuantities',
  initialState,
  extraReducers: (builder) => builder.addCase(revertAll, () => initialState),
  reducers: {
    getPartQuantitiesByWorkOrder(
      state: PartQuantityState,
      action: PayloadAction<{ id: number; partQuantities: PartQuantity[] }>
    ) {
      const { partQuantities, id } = action.payload;
      state.partQuantitiesByWorkOrder[id] = partQuantities;
      state.failedPartQuantities[id] = false;
    },
    getPartQuantitiesByPurchaseOrder(
      state: PartQuantityState,
      action: PayloadAction<{ id: number; partQuantities: PartQuantity[] }>
    ) {
      const { partQuantities, id } = action.payload;
      state.partQuantitiesByPurchaseOrder[id] = partQuantities;
    },
    editWOPartQuantity(
      state: PartQuantityState,
      action: PayloadAction<{
        workOrderId: number;
        id: number;
        partQuantity: PartQuantity;
      }>
    ) {
      const { partQuantity, id, workOrderId } = action.payload;
      state.partQuantitiesByWorkOrder[workOrderId] =
        state.partQuantitiesByWorkOrder[workOrderId].map((pq) => {
          if (pq.id === id) {
            return partQuantity;
          } else return pq;
        });
    },
    editPOPartQuantity(
      state: PartQuantityState,
      action: PayloadAction<{
        purchaseOrderId: number;
        id: number;
        partQuantity: PartQuantity;
      }>
    ) {
      const { partQuantity, id, purchaseOrderId } = action.payload;
      state.partQuantitiesByPurchaseOrder[purchaseOrderId] =
        state.partQuantitiesByPurchaseOrder[purchaseOrderId].map((pq) => {
          if (pq.id === id) {
            return partQuantity;
          } else return pq;
        });
    },
    setFailedByWorkOrder(
      state: PartQuantityState,
      action: PayloadAction<{ id: number }>
    ) {
      state.failedPartQuantities[action.payload.id] = true;
    },
    setSavingByWorkOrder(
      state: PartQuantityState,
      action: PayloadAction<{ saving: boolean; id: number }>
    ) {
      const { saving, id } = action.payload;
      state.savingPartQuantities[id] = saving;
    },
    setLoadingByWorkOrder(
      state: PartQuantityState,
      action: PayloadAction<{ loading: boolean; id: number }>
    ) {
      const { loading, id } = action.payload;
      state.loadingPartQuantities = {
        ...state.loadingPartQuantities,
        [id]: loading
      };
    },
    deletePartQuantity(
      state: PartQuantityState,
      action: PayloadAction<{ id: number }>
    ) {
      const { id } = action.payload;
      for (const key of Object.keys(state.partQuantitiesByWorkOrder)) {
        state.partQuantitiesByWorkOrder[Number(key)] =
          state.partQuantitiesByWorkOrder[Number(key)].filter(
            (pq) => pq.id !== id
          );
      }
      for (const key of Object.keys(state.partQuantitiesByPurchaseOrder)) {
        state.partQuantitiesByPurchaseOrder[Number(key)] =
          state.partQuantitiesByPurchaseOrder[Number(key)].filter(
            (pq) => pq.id !== id
          );
      }
    }
  }
});

export const reducer = slice.reducer;

// Last load or save started for each work order. An outdated answer is not used: the next save replaces the whole
// list, so starting from an old one would drop a part.
const latestByWorkOrder: { [id: number]: number } = {};
const nextVersion = (id: number) =>
  (latestByWorkOrder[id] = (latestByWorkOrder[id] ?? 0) + 1);

export const getPartQuantitiesByWorkOrder =
  (id: number): AppThunk =>
  async (dispatch) => {
    const version = nextVersion(id);
    dispatch(slice.actions.setLoadingByWorkOrder({ id, loading: true }));
    try {
      const partQuantities = await api.get<PartQuantity[]>(
        `${basePath}/work-order/${id}`
      );
      if (latestByWorkOrder[id] !== version) return;
      dispatch(
        slice.actions.getPartQuantitiesByWorkOrder({ id, partQuantities })
      );
    } catch {
      if (latestByWorkOrder[id] === version)
        dispatch(slice.actions.setFailedByWorkOrder({ id }));
    } finally {
      if (latestByWorkOrder[id] === version)
        dispatch(slice.actions.setLoadingByWorkOrder({ id, loading: false }));
    }
  };

export const getPartQuantitiesByPurchaseOrder =
  (id: number): AppThunk =>
  async (dispatch) => {
    const partQuantities = await api.get<PartQuantity[]>(
      `${basePath}/purchase-order/${id}`
    );
    dispatch(
      slice.actions.getPartQuantitiesByPurchaseOrder({ id, partQuantities })
    );
  };

export const editWOPartQuantities =
  (id: number, parts: number[]): AppThunk =>
  async (dispatch) => {
    const version = nextVersion(id);
    dispatch(slice.actions.setSavingByWorkOrder({ id, saving: true }));
    try {
      const partQuantities = await api.patch<PartQuantity[]>(
        `${basePath}/work-order/${id}`,
        parts,
        null
      );
      // A load started in the meantime: there is no telling which answer is newer, so read again
      if (latestByWorkOrder[id] !== version) {
        await dispatch(getPartQuantitiesByWorkOrder(id));
        return;
      }
      dispatch(
        slice.actions.getPartQuantitiesByWorkOrder({ id, partQuantities })
      );
      dispatch(slice.actions.setLoadingByWorkOrder({ id, loading: false }));
    } catch (error) {
      // It may have reached the server anyway: start again from the actual list
      await dispatch(getPartQuantitiesByWorkOrder(id));
      throw error;
    } finally {
      dispatch(slice.actions.setSavingByWorkOrder({ id, saving: false }));
    }
  };

export const editPOPartQuantities =
  (id: number, partQuantities: { part: Part; quantity: number }[]): AppThunk =>
  async (dispatch) => {
    const partQuantitiesResponse = await api.patch<PartQuantity[]>(
      `${basePath}/purchase-order/${id}`,
      partQuantities,
      null
    );
    dispatch(
      slice.actions.getPartQuantitiesByPurchaseOrder({
        id,
        partQuantities: partQuantitiesResponse
      })
    );
  };
export const editPartQuantity =
  (rootId: number, id: number, quantity: number, isPO: boolean): AppThunk =>
  async (dispatch) => {
    const partQuantity = await api.patch<PartQuantity>(`${basePath}/${id}`, {
      quantity
    });
    if (isPO)
      dispatch(
        slice.actions.editPOPartQuantity({
          purchaseOrderId: rootId,
          id,
          partQuantity
        })
      );
    else
      dispatch(
        slice.actions.editWOPartQuantity({
          workOrderId: rootId,
          id,
          partQuantity
        })
      );
  };

export const deletePartQuantity =
  (id: number): AppThunk =>
  async (dispatch) => {
    await api.deletes(`${basePath}/${id}`);
    dispatch(slice.actions.deletePartQuantity({ id }));
  };

export default slice;
