export type ListStatus = 'idle' | 'loading' | 'ready' | 'forbidden' | 'failed';

export interface ListRequestState {
  status: ListStatus;
  requestId?: string;
}

export const initialListRequest: ListRequestState = { status: 'idle' };

export function listFailure(error: unknown): ListStatus {
  return (error as { status?: number })?.status === 403 ? 'forbidden' : 'failed';
}
