import { useCallback, useEffect, useRef, useState } from 'react';

export class RequestError extends Error {
  constructor(
    readonly code: string,
    readonly details?: { availableGrams?: number; left?: number; productId?: string },
  ) {
    super(code);
  }
}

export async function api<T = void>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      ...(body !== undefined && {
        headers: { 'Content-Type': body instanceof Blob ? body.type : 'application/json' },
        body: body instanceof Blob ? body : JSON.stringify(body),
      }),
    });
  } catch {
    throw new RequestError('network');
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new RequestError(data?.error ?? 'server_error', data?.details);
  return data as T;
}

export const toRequestError = (err: unknown) =>
  err instanceof RequestError ? err : new RequestError('server_error');

/** Loads data for a page, with a way to load it again. */
export function useLoad<T>(path: string) {
  // Kept with its path, so data for one path is never shown for another.
  const [loaded, setLoaded] = useState<{ path: string; data?: T; error?: RequestError }>({ path });
  const current = useRef(path);

  const reload = useCallback(async () => {
    try {
      const data = await api<T>(path);
      if (current.current === path) setLoaded({ path, data });
    } catch (err) {
      const error = toRequestError(err);
      if (current.current === path) {
        setLoaded((old) => ({ path, data: old.path === path ? old.data : undefined, error }));
      }
    }
  }, [path]);

  useEffect(() => {
    current.current = path;
    void reload();
  }, [path, reload]);

  const { data, error } = loaded.path === path ? loaded : {};
  return { data, error, reload };
}
