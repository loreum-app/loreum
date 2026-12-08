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
  provisionalLayout,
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
 * The home position of every entity in the model, or null before the first
 * layout of this world is ready. A cached layout for the same entities and
 * connections is returned as soon as the page has hydrated; server rendering
 * and the hydrating render return null. Otherwise a Web Worker lays the world
 * out, starting from the positions shown so far or the stale cached ones, and
 * the result is cached.
 *
 * When the entities or connections change after a layout was shown (a save
 * that connects a new pair, or a reload after another tab's change), the hook
 * keeps returning positions while the worker runs: the previous ones, with
 * each new entity beside its connections (provisionalLayout). The scene stays
 * mounted and eases every entity to its new home when the worker answers.
 *
 * When the worker cannot start or fails, the layout runs on the main thread,
 * with the force-layout code loaded on demand. If that fails too, the error
 * is thrown during render for the nearest error boundary. A later change to
 * the world tries again.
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

  const worldKey = JSON.stringify([audience, worldSlug]);
  const requestKey = JSON.stringify([audience, worldSlug, signature]);
  const [computed, setComputed] = useState<{
    requestKey: string;
    positions: Map<string, Vec3>;
  } | null>(null);
  const [failure, setFailure] = useState<{
    requestKey: string;
    error: Error;
  } | null>(null);

  const settledPositions =
    current ??
    (computed?.requestKey === requestKey ? computed.positions : null);

  // The last settled layout returned for this world and audience. While a
  // changed world is laid out again, the hook builds on it.
  const [shown, setShown] = useState<{
    worldKey: string;
    positions: Map<string, Vec3>;
  } | null>(null);
  if (
    settledPositions !== null &&
    (shown?.positions !== settledPositions || shown.worldKey !== worldKey)
  ) {
    setShown({ worldKey, positions: settledPositions });
  }
  const previous = shown?.worldKey === worldKey ? shown.positions : null;
  const provisional = useMemo(
    () =>
      settledPositions === null && previous !== null
        ? provisionalLayout(input, previous)
        : null,
    [settledPositions, previous, input],
  );

  // The effect reads the latest input and shown positions through a ref, so a
  // refetch that leaves the signature unchanged does not restart the worker.
  const latest = useRef<{
    input: LayoutInput;
    previous: Map<string, Vec3> | null;
  }>({ input, previous });
  useLayoutEffect(() => {
    latest.current = { input, previous };
  }, [input, previous]);

  const settled = settledPositions !== null;
  useEffect(() => {
    if (settled) return;
    const key = { audience, worldSlug };
    // During hydration the store still reports the server's null, so check
    // the storage itself before starting work the cache already holds.
    const stored = parseCachedLayout(readCachedLayoutText(key));
    if (stored?.signature === signature) return;

    // The positions on screen are the best start: entities that stay keep
    // their places. Without them, the stale cached layout is the next best.
    const warmStart = latest.current.previous ?? stored?.positions ?? null;
    const request: LayoutRequest = {
      ...latest.current.input,
      seed: LAYOUT_SEED,
      warmStart: warmStart ? [...warmStart] : null,
    };
    let cancelled = false;
    const finish = (positions: Map<string, Vec3>) => {
      if (cancelled) return;
      writeCachedLayout(key, { signature, positions }, Date.now());
      setComputed({ requestKey, positions });
    };
    const runOnMainThread = async (workerError: unknown) => {
      try {
        // Loaded only here, so the page never downloads d3-force-3d unless
        // the worker can't run it.
        const { runLayoutRequest } = await import("@/lib/galaxy/force-layout");
        if (cancelled) return;
        finish(new Map(runLayoutRequest(request).positions));
      } catch (error) {
        if (cancelled) return;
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
      void runOnMainThread(error);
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
      void runOnMainThread(new Error(event.message || "Layout worker error"));
    };
    worker.postMessage(request);
    return () => {
      cancelled = true;
      worker.terminate();
    };
  }, [settled, audience, worldSlug, signature, requestKey]);

  if (failure?.requestKey === requestKey) throw failure.error;
  return settledPositions ?? provisional;
}
