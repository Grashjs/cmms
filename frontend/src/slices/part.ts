import type { PayloadAction } from '@reduxjs/toolkit';
import { createSlice, nanoid } from '@reduxjs/toolkit';
import { initialListRequest, ListRequestState, listFailure } from 'src/models/listRequest';
import { getInitialPage, Page, SearchCriteria } from 'src/models/owns/page';
import type { AppThunk } from 'src/store';
import Part, { PartMiniDTO } from '../models/owns/part';
import api from '../utils/api';
import { revertAll } from 'src/utils/redux';
import { cancellableFetch } from 'src/utils/cancellableRequest';

const basePath = 'parts';

interface PartState {
  parts: Page<Part>;
  singlePart: Part;
  partsMini: PartMiniDTO[];
  loadingGet: boolean;
  listRequest: ListRequestState;
}

const initialState: PartState = {
  parts: getInitialPage<Part>(),
  singlePart: null,
  partsMini: [],
  loadingGet: false,
  listRequest: initialListRequest
};

const slice = createSlice({
  name: 'parts',
  initialState,
  extraReducers: (builder) => builder.addCase(revertAll, () => initialState),
  reducers: {
    setListRequest(state: PartState, action: PayloadAction<ListRequestState>) {
      state.listRequest = action.payload;
    },
    getParts(state: PartState, action: PayloadAction<{ parts: Page<Part> }>) {
      const { parts } = action.payload;
      state.parts = parts;
    },
    getSinglePart(state: PartState, action: PayloadAction<{ part: Part }>) {
      const { part } = action.payload;
      state.singlePart = part;
    },
    editPart(state: PartState, action: PayloadAction<{ part: Part }>) {
      const { part } = action.payload;
      const inContent = state.parts.content.some(
        (part1) => part1.id === part.id
      );
      if (inContent) {
        state.parts.content = state.parts.content.map((part1) => {
          if (part1.id === part.id) {
            return part;
          }
          return part1;
        });
      } else {
        state.singlePart = part;
      }
    },
    getPartsMini(
      state: PartState,
      action: PayloadAction<{ parts: PartMiniDTO[] }>
    ) {
      const { parts } = action.payload;
      state.partsMini = parts;
    },
    addPart(state: PartState, action: PayloadAction<{ part: Part }>) {
      const { part } = action.payload;
      state.parts.content = [part, ...state.parts.content];
    },
    deletePart(state: PartState, action: PayloadAction<{ id: number }>) {
      const { id } = action.payload;
      const partIndex = state.parts.content.findIndex((part) => part.id === id);
      if (partIndex !== -1) state.parts.content.splice(partIndex, 1);
    },
    setLoadingGet(
      state: PartState,
      action: PayloadAction<{ loading: boolean }>
    ) {
      const { loading } = action.payload;
      state.loadingGet = loading;
    },
    clearSinglePart(state: PartState, action: PayloadAction<{}>) {
      state.singlePart = null;
    }
  }
});

export const reducer = slice.reducer;

export const getParts =
  (criteria: SearchCriteria): AppThunk =>
  async (dispatch, getState) => {
    const requestId = nanoid();
    const isCurrent = () => getState().parts.listRequest.requestId === requestId;
    dispatch(slice.actions.setListRequest({ status: 'loading', requestId }));
    try {
      await cancellableFetch(
      dispatch,
      'getParts',
      (signal) =>
        api.post<Page<Part>>(`${basePath}/search`, criteria, { signal }),
      (parts) => {
        if (!isCurrent()) return;
        dispatch(slice.actions.getParts({ parts }));
        dispatch(slice.actions.setListRequest({ status: 'ready' }));
      });
    } catch (error) {
      if (isCurrent()) dispatch(slice.actions.setListRequest({ status: listFailure(error) }));
    }
  };

export const getSinglePart =
  (id: number): AppThunk =>
  async (dispatch) => {
    dispatch(slice.actions.setLoadingGet({ loading: true }));
    const part = await api.get<Part>(`${basePath}/${id}`);
    dispatch(slice.actions.getSinglePart({ part }));
    dispatch(slice.actions.setLoadingGet({ loading: false }));
  };

export const editPart =
  (id: number, part): AppThunk =>
  async (dispatch) => {
    const partResponse = await api.patch<Part>(`${basePath}/${id}`, part);
    dispatch(slice.actions.editPart({ part: partResponse }));
  };
export const getPartsMini = (): AppThunk => async (dispatch) => {
  const parts = await api.get<PartMiniDTO[]>(`${basePath}/mini`);
  dispatch(slice.actions.getPartsMini({ parts }));
};
export const addPart =
  (part): AppThunk =>
  async (dispatch) => {
    const partResponse = await api.post<Part>(basePath, part);
    dispatch(slice.actions.addPart({ part: partResponse }));
    return partResponse;
  };
export const deletePart =
  (id: number): AppThunk =>
  async (dispatch) => {
    const partResponse = await api.deletes<{ success: boolean }>(
      `${basePath}/${id}`
    );
    const { success } = partResponse;
    if (success) {
      dispatch(slice.actions.deletePart({ id }));
    }
  };
export const clearSinglePart = (): AppThunk => async (dispatch) => {
  dispatch(slice.actions.clearSinglePart({}));
};

export const restockPart =
  (
    id: number,
    partRestockDTO: { quantity: number; description?: string }
  ): AppThunk =>
  async (dispatch, getState) => {
    await api.post(`${basePath}/${id}/restock`, partRestockDTO);
    const { singlePart, parts } = getState().parts;
    const current = singlePart?.id === id ? singlePart : parts.content.find((p) => p.id === id);
    if (current) {
      dispatch(slice.actions.editPart({ part: { ...current, quantity: current.quantity + partRestockDTO.quantity } }));
    }
  };

export default slice;
