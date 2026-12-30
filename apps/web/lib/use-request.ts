"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, onWorldWrite } from "@/lib/api";

export interface RequestState<T> {
  /** The last answer, kept while a newer one loads. */
  data: T | null;
  /** Why there is no answer, or none newer than `data`. */
  error: string | null;
  retry: () => void;
}

/**
 * Loads what one part of a page shows. `load` starts again whenever it is a
 * new function, so callers wrap it in useCallback. With `refreshOnWriteTo`, it
 * also loads again after each change that this tab saves in that world.
 */
export function useRequest<T>(
  load: () => Promise<T>,
  failureMessage: string,
  { refreshOnWriteTo }: { refreshOnWriteTo?: string } = {},
): RequestState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let stale = false;
    load().then(
      (loaded) => {
        if (stale) return;
        setData(loaded);
        setError(null);
      },
      (err: unknown) => {
        if (stale) return;
        setError(err instanceof ApiError ? err.message : failureMessage);
      },
    );
    return () => {
      stale = true;
    };
  }, [load, failureMessage, attempt]);

  useEffect(() => {
    if (refreshOnWriteTo === undefined) return;
    return onWorldWrite((slug) => {
      if (slug === refreshOnWriteTo) retry();
    });
  }, [refreshOnWriteTo, retry]);

  return { data, error, retry };
}
