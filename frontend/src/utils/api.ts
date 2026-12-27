import { apiUrl } from '../config';

type Options = RequestInit & { raw?: boolean; accept?: string; headers?: HeadersInit };

const REFRESH_URL = `${apiUrl}auth/refresh`;

let refreshPromise: Promise<boolean> | null = null;

function clearTokens(): void {
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
}

async function performRefresh(): Promise<boolean> {
  const refreshToken = localStorage.getItem('refreshToken');
  if (!refreshToken) {
    return false;
  }
  try {
    const response = await fetch(REFRESH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ refreshToken })
    });
    if (!response.ok) {
      clearTokens();
      return false;
    }
    const data = await response.json();
    if (!data?.accessToken) {
      clearTokens();
      return false;
    }
    localStorage.setItem('accessToken', data.accessToken);
    if (data.refreshToken) {
      localStorage.setItem('refreshToken', data.refreshToken);
    }
    return true;
  } catch {
    clearTokens();
    return false;
  }
}

export function refreshAccessToken(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = performRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

function isRefreshRequest(url: string): boolean {
  return url.replace(/\/+$/, '').endsWith('/auth/refresh');
}

let onConflictError: (() => void) | null = null;
let onSessionExpired: (() => void) | null = null;

/**
 * Registers a callback invoked when a request is rejected with 401 and the
 * session cannot be recovered with the refresh token (e.g. the session was
 * revoked from another device). The auth context uses it to sign the user out
 * locally so they are sent back to the login screen.
 */
export function setSessionExpiredHandler(handler: () => void): () => void {
  onSessionExpired = handler;
  return () => {
    onSessionExpired = null;
  };
}

export function setConflictErrorHandler(handler: () => void): () => void {
  onConflictError = handler;
  return () => {
    onConflictError = null;
  };
}

async function doFetch<T>(
  url: string,
  options: Options,
  retried: boolean
): Promise<T> {
  const hadSession = !!localStorage.getItem('accessToken');
  const { accept, ...fetchOptions } = options ?? {};
  const headers = authHeader(false) as Record<string, string>;
  if (accept) headers.Accept = accept;
  const response = await fetch(url, { headers, ...fetchOptions });
  if (!response.ok) {
    if (response.status === 401 && !retried && !isRefreshRequest(url)) {
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        return doFetch<T>(url, options, true);
      }
    }
    if (
      response.status === 401 &&
      hadSession &&
      !isRefreshRequest(url) &&
      onSessionExpired
    ) {
      onSessionExpired();
    }
    if (response.status === 409) {
      if (onConflictError) onConflictError();
      throw new Error('conflict_error');
    }
    let body: any = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    // Some error responses (e.g. 401s emitted by the JWT filter) have no JSON
    // body. Never surface a bare "null" to the user.
    const err = new Error(body == null ? '' : JSON.stringify(body));
    (err as any).status = response.status;
    throw err;
  }
  if (options?.raw) return response as unknown as Promise<T>;
  return response.json() as Promise<T>;
}

function api<T>(url: string, options: Options): Promise<T> {
  return doFetch<T>(url, options, false);
}

function get<T>(url, options?: Options) {
  return api<T>(apiUrl + url, options);
}

function post<T>(url, data, options?: Options, isNotJson?: boolean) {
  return api<T>(apiUrl + url, {
    ...options,
    method: 'POST',
    body: isNotJson ? data : JSON.stringify(data)
  });
}

function patch<T>(url, data, options?: Options) {
  return api<T>(apiUrl + url, {
    ...options,
    method: 'PATCH',
    body: JSON.stringify(data)
  });
}

function deletes<T>(url, options?: Options) {
  return api<T>(apiUrl + url, { ...options, method: 'DELETE' });
}

export function authHeader(publicRoute: boolean): HeadersInit {
  let accessToken = localStorage.getItem('accessToken');

  if (!publicRoute && accessToken) {
    return {
      Authorization: 'Bearer ' + accessToken,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    };
  } else {
    return {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    };
  }
}

export const getErrorMessage = (
  error: any,
  defaultMessage: string = 'An error occurred'
): string => {
  const raw: unknown = error?.message;
  if (typeof raw !== 'string' || raw.trim() === '' || raw === 'null') {
    return defaultMessage;
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return typeof parsed.message === 'string' && parsed.message.trim() !== ''
        ? parsed.message
        : defaultMessage;
    }
    return typeof parsed === 'string' && parsed.trim() !== ''
      ? parsed
      : defaultMessage;
  } catch {
    return raw;
  }
};

export const isNetworkError = (error: any): boolean => {
  if (!error) return false;
  if (error instanceof TypeError) return true;
  if (error?.status === 502) return true;
  const message = String(error?.message ?? '').toLowerCase();
  return (
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('network error') ||
    message.includes('load failed') ||
    message.includes('connection refused') ||
    message.includes('err_connection_refused')
  );
};

function put<T>(url, options?: Options) {
  return api<T>(apiUrl + url, { ...options, method: 'PUT' });
}

export default { get, patch, post, deletes, put };
