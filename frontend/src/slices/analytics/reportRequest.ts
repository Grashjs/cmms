import { nanoid } from '@reduxjs/toolkit';

export type ReportRequest = {
  scope: string;
  requestId: string;
  status: 'loading' | 'ready' | 'failed';
};

export const reportScope = (...filters: (Date | number | undefined)[]) =>
  JSON.stringify(filters);

export function isReportReady(
  request: ReportRequest | undefined,
  ...filters: (Date | number | undefined)[]
) {
  return getReportStatus(request, ...filters) === 'ready';
}

export function getReportStatus(
  request: ReportRequest | undefined,
  ...filters: (Date | number | undefined)[]
): ReportRequest['status'] {
  return request?.scope === reportScope(...filters) ? request.status : 'loading';
}

export async function loadAnalyticsReport<T>(
  scope: string,
  getCurrent: () => ReportRequest | undefined,
  setCurrent: (request: ReportRequest) => void,
  load: () => Promise<T>,
  apply: (result: T) => void
) {
  const requestId = nanoid();
  setCurrent({ scope, requestId, status: 'loading' });
  let result: T;
  try {
    result = await load();
  } catch {
    if (getCurrent()?.requestId === requestId)
      setCurrent({ scope, requestId, status: 'failed' });
    return;
  }
  if (getCurrent()?.requestId !== requestId) return;
  apply(result);
  setCurrent({ scope, requestId, status: 'ready' });
}
