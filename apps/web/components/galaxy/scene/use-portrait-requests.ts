import { useEffect, useState } from "react";
import type { PortraitQueue } from "./portrait-queue";

export interface PortraitRequests<T> {
  /**
   * Asks for the portrait at `url` unless it is loaded or loading. Portraits
   * of higher `priority` load first.
   */
  request(url: string, priority: number): void;
  /** The loaded portrait at `url`, or null while it is not loaded. */
  loaded(url: string): T | null;
  /** Asks again for every wanted portrait that is neither loaded nor loading. */
  resume(): void;
  /** Cancels the waiting requests; those not loaded are asked again on resume. */
  suspend(): void;
  /**
   * Calls `onLoaded` with each portrait as it loads, until the returned
   * function is called.
   */
  listen(onLoaded: (url: string, portrait: T) => void): () => void;
}

/**
 * One map's portrait requests to the page's shared queue. A portrait counts
 * as loaded only once it has loaded: a cancelled or failed load is
 * forgotten and asked for again when the map mounts again.
 */
function portraitRequests<T>(queue: PortraitQueue<T>): PortraitRequests<T> {
  const owner = {};
  let listener: ((url: string, portrait: T) => void) | null = null;
  const loaded = new Map<string, T>();
  /** Asked for and not loaded, with their priority. */
  const wanted = new Map<string, number>();
  /** The request under way for each URL. */
  const loading = new Map<string, Promise<T | null>>();

  function ask(url: string, priority: number) {
    const request = queue.request(url, priority, owner);
    loading.set(url, request);
    void request.then((portrait) => {
      // A request dropped by suspend is no longer this map's.
      if (loading.get(url) !== request) return;
      loading.delete(url);
      if (portrait === null) return;
      wanted.delete(url);
      loaded.set(url, portrait);
      listener?.(url, portrait);
    });
  }

  return {
    request(url, priority) {
      if (loaded.has(url) || loading.has(url)) return;
      wanted.set(url, priority);
      ask(url, priority);
    },
    loaded: (url) => loaded.get(url) ?? null,
    resume() {
      for (const [url, priority] of wanted) {
        if (!loading.has(url)) ask(url, priority);
      }
    },
    suspend() {
      queue.cancel(owner);
      loading.clear();
    },
    listen(onLoaded) {
      listener = onLoaded;
      return () => {
        if (listener === onLoaded) listener = null;
      };
    },
  };
}

/**
 * A map's portrait requests, cancelled while it is unmounted and resumed
 * when it mounts again, so a remount (StrictMode's in development, or an
 * <Activity> shown again) does not leave portraits blank.
 */
export function usePortraitRequests<T>(
  queue: PortraitQueue<T>,
): PortraitRequests<T> {
  const [requests] = useState(() => portraitRequests(queue));
  useEffect(() => {
    requests.resume();
    return () => requests.suspend();
  }, [requests]);
  return requests;
}
