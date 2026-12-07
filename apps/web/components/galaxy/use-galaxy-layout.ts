"use client";

import { useEffect, useMemo, useState } from "react";
import {
  LAYOUT_SEED,
  layoutInput,
  layoutSignature,
  type LayoutRequest,
  type LayoutResponse,
  type Vec3,
} from "@/lib/galaxy/layout";
import type { GalaxyModel } from "@/lib/galaxy/model";

/*
 * Layouts are cached in this browser's localStorage, one entry per cache key
 * (a world), as { signature, positions }. The signature identifies the world's
 * entities and connected pairs (layoutSignature), so cached positions are
 * used as they are only while both sets are unchanged. After a change, the
 * worker lays the world out again starting from the cached positions, so the
 * entities already placed barely move, and the result replaces the entry.
 *
 * Storage can be unavailable (private windows, blocked site data, a full
 * quota). Then the layout is computed on each visit, and nothing is shown.
 * The "v1" in the key changes whenever the force parameters change, so
 * positions from older parameters are not reused.
 */
const STORAGE_PREFIX = "loreum:galaxy-layout:v1:";

interface CachedLayout {
  signature: string;
  positions: Map<string, Vec3>;
}

function isVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

function readCachedLayout(cacheKey: string): CachedLayout | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_PREFIX + cacheKey);
  } catch {
    return null;
  }
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    !("signature" in parsed) ||
    !("positions" in parsed) ||
    typeof parsed.signature !== "string" ||
    !Array.isArray(parsed.positions)
  ) {
    return null;
  }
  const positions = new Map<string, Vec3>();
  for (const entry of parsed.positions as unknown[]) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== "string" ||
      !isVec3(entry[1])
    ) {
      return null;
    }
    positions.set(entry[0], entry[1]);
  }
  return { signature: parsed.signature, positions };
}

function writeCachedLayout(cacheKey: string, layout: CachedLayout): void {
  try {
    window.localStorage.setItem(
      STORAGE_PREFIX + cacheKey,
      JSON.stringify({
        signature: layout.signature,
        positions: [...layout.positions],
      }),
    );
  } catch {
    // Storage full or blocked: the next visit lays the world out again.
  }
}

/**
 * The home position of every entity in the model, or null while the layout
 * worker runs. Cached positions for the same entities and connections are
 * returned on the first render. The hook reads localStorage while rendering,
 * so the component that calls it must render only in the browser.
 *
 * A worker failure is thrown during render, for the nearest error boundary.
 */
export function useGalaxyLayout(
  model: GalaxyModel,
  cacheKey: string,
): Map<string, Vec3> | null {
  const input = useMemo(() => layoutInput(model), [model]);
  const signature = useMemo(() => layoutSignature(model), [model]);
  // Read again whenever the world changes, which is when the worker may
  // have rewritten the entry.
  const { current, warmStart } = useMemo(() => {
    const cached = readCachedLayout(cacheKey);
    return {
      current: cached?.signature === signature ? cached.positions : null,
      warmStart: cached?.positions ?? null,
    };
  }, [cacheKey, signature]);

  const requestKey = JSON.stringify([cacheKey, signature]);
  const [computed, setComputed] = useState<{
    requestKey: string;
    positions: Map<string, Vec3>;
  } | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);

  const settled = current !== null || computed?.requestKey === requestKey;
  useEffect(() => {
    if (settled) return;
    const worker = new Worker(
      new URL("../../lib/galaxy/layout.worker.ts", import.meta.url),
    );
    worker.onmessage = (event: MessageEvent<LayoutResponse>) => {
      const positions = new Map(event.data.positions);
      writeCachedLayout(cacheKey, { signature, positions });
      setComputed({ requestKey, positions });
      worker.terminate();
    };
    worker.onerror = (event: ErrorEvent) => {
      setFailure(
        new Error(`The galaxy layout failed: ${event.message || "unknown"}`),
      );
      worker.terminate();
    };
    const request: LayoutRequest = {
      ...input,
      seed: LAYOUT_SEED,
      warmStart: warmStart ? [...warmStart] : null,
    };
    worker.postMessage(request);
    return () => worker.terminate();
  }, [settled, warmStart, input, cacheKey, signature, requestKey]);

  if (failure) throw failure;
  if (current !== null) return current;
  return computed?.requestKey === requestKey ? computed.positions : null;
}
