'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError, apiGet, type Query } from './client';

export interface ApiState<T> {
  data: T | null;
  error: ApiClientError | null;
  loading: boolean;
  refreshing: boolean;
  refresh: () => void;
  lastUpdated: number | null;
}

/**
 * Minimal data-fetching hook with explicit loading / empty / error states
 * (a hard requirement of the acceptance criteria) and stale-response protection.
 */
export function useApi<T>(path: string | null, params?: Query, deps: unknown[] = []): ApiState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiClientError | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const requestId = useRef(0);
  const hasData = useRef(false);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  const serializedParams = JSON.stringify(params ?? {});
  useEffect(() => {
    if (!path) {
      setLoading(false);
      return;
    }
    const current = ++requestId.current;
    if (hasData.current) setRefreshing(true);
    else setLoading(true);

    apiGet<T>(path, params)
      .then((result) => {
        if (current !== requestId.current) return;
        setData(result);
        setError(null);
        hasData.current = true;
        setLastUpdated(Date.now());
      })
      .catch((caught: ApiClientError) => {
        if (current !== requestId.current) return;
        setError(caught);
      })
      .finally(() => {
        if (current !== requestId.current) return;
        setLoading(false);
        setRefreshing(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, serializedParams, nonce, ...deps]);

  return { data, error, loading, refreshing, refresh, lastUpdated };
}
