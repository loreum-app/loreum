"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  LAYOUT_SEED,
  layoutInput,
  layoutSignature,
  runLayoutRequest,
  type LayoutInput,
  type LayoutRequest,
  type LayoutResponse,
  type Vec3,
} from "@/lib/galaxy/layout";
import {
  parseCachedLayout,
  readCachedLayoutText,
  subscribeToCachedLayouts,
  writeCachedLayout,
  type GalaxyLayoutKey,
} from "@/lib/galaxy/layout-cache";
import type { GalaxyModel } from "@/lib/galaxy/model";

const noCachedLayout = () => null;

/**
 * The home position of every entity in the model, or null while the layout
 * runs. A cached layout for the same entities and connections is returned as
 * soon as the page has hydrated; server rendering and the hydrating render
 * return null. Otherwise a Web Worker lays the world out, starting from the
 * stale cached positions when there are any, and the result is cached.
 *
 * When the worker cannot start or fails, the layout runs on the main thread.
 * If that fails too, the error is thrown during render for the nearest error
 * boundary. A later change to the world tries again.
 */
export function useGalaxyLayout(
  model: GalaxyModel,
  cacheKey: GalaxyLayoutKey,
): Map<string, Vec3> | null {
  const { audience, worldSlug } = cacheKey;
  const input = useMemo(() => layoutInput(model), [model]);
  const signature = useMemo(() => layoutSignature(model), [model]);

  const cachedText = useSyncExternalStore(
    subscribeToCachedLayouts,
    useCallback(
      () => readCachedLayoutText({ audience, worldSlug }),
      [audience, worldSlug],
    ),
    noCachedLayout,
  );
  // Parsed once per stored text, so the returned map keeps its identity.
  const cached = useMemo(() => parseCachedLayout(cachedText), [cachedText]);
  const current = cached?.signature === signature ? cached.positions : null;

  const requestKey = JSON.stringify([audience, worldSlug, signature]);
  const [computed, setComputed] = useState<{
    requestKey: string;
    positions: Map<string, Vec3>;
  } | null>(null);
  const [failure, setFailure] = useState<{
    requestKey: string;
    error: Error;
  } | null>(null);

  // The effect reads the latest input through a ref, so a refetch that
  // leaves the signature unchanged does not restart the worker.
  const latestInput = useRef<LayoutInput>(input);
  useLayoutEffect(() => {
    latestInput.current = input;
  }, [input]);

  const settled = current !== null || computed?.requestKey === requestKey;
  useEffect(() => {
    if (settled) return;
    const key = { audience, worldSlug };
    // During hydration the store still reports the server's null, so check
    // the storage itself before starting work the cache already holds.
    const stored = parseCachedLayout(readCachedLayoutText(key));
    if (stored?.signature === signature) return;

    const request: LayoutRequest = {
      ...latestInput.current,
      seed: LAYOUT_SEED,
      warmStart: stored ? [...stored.positions] : null,
    };
    let cancelled = false;
    const finish = (positions: Map<string, Vec3>) => {
      if (cancelled) return;
      writeCachedLayout(key, { signature, positions }, Date.now());
      setComputed({ requestKey, positions });
    };
    const runOnMainThread = (workerError: unknown) => {
      if (cancelled) return;
      try {
        finish(new Map(runLayoutRequest(request).positions));
      } catch (error) {
        setFailure({
          requestKey,
          error: new Error("The galaxy layout failed", {
            cause: { workerError, error },
          }),
        });
      }
    };

    let worker: Worker;
    try {
      // Turbopack bundles the worker only with `type: "module"`; without it
      // the build copies layout.worker.ts as a plain asset, the browser can't
      // run it, and every layout falls back to the main thread.
      worker = new Worker(
        new URL("../../lib/galaxy/layout.worker.ts", import.meta.url),
        { type: "module" },
      );
    } catch (error) {
      runOnMainThread(error);
      return () => {
        cancelled = true;
      };
    }
    worker.onmessage = (event: MessageEvent<LayoutResponse>) => {
      worker.terminate();
      finish(new Map(event.data.positions));
    };
    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault();
      worker.terminate();
      runOnMainThread(new Error(event.message || "Layout worker error"));
    };
    worker.postMessage(request);
    return () => {
      cancelled = true;
      worker.terminate();
    };
  }, [settled, audience, worldSlug, signature, requestKey]);

  if (failure?.requestKey === requestKey) throw failure.error;
  if (current !== null) return current;
  return computed?.requestKey === requestKey ? computed.positions : null;
}
