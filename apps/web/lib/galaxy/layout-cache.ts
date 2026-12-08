import type { Vec3 } from "./layout";

/*
 * Galaxy layouts cached in this browser's localStorage, one entry per world
 * and audience, as { signature, positions, at }. The signature identifies the
 * world's entities and connected pairs (layoutSignature), so cached positions
 * are reused as they are only while both are unchanged.
 *
 * The cache shares the origin's storage quota with unsaved drafts, which
 * matter more, so it is bounded: writing keeps only the most recently written
 * worlds, and a write that hits the quota removes every other layout and tries
 * once more. Signing out removes every layout (forgetGalaxyLayouts), because
 * the keys name private worlds.
 *
 * Storage can be unavailable (private windows, blocked site data). Then each
 * visit lays the world out again, and nothing is shown. The "v1" changes
 * whenever the force parameters change, so older positions are not reused.
 */
const STORAGE_PREFIX = "loreum:galaxy-layout:";
const VERSION = "v1:";
export const MAX_CACHED_LAYOUTS = 8;

/** Who is looking: the workspace and the public wiki can show different entities. */
export type GalaxyAudience = "workspace" | "wiki";

/** Identifies one world's layout as seen by one audience. */
export interface GalaxyLayoutKey {
  audience: GalaxyAudience;
  worldSlug: string;
}

export interface CachedLayout {
  signature: string;
  positions: Map<string, Vec3>;
}

function storageKey(key: GalaxyLayoutKey): string {
  const audience = key.audience === "workspace" ? "ws" : "wiki";
  return `${STORAGE_PREFIX}${VERSION}${audience}:${key.worldSlug}`;
}

function galaxyKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
  }
  return keys;
}

/** The stored entry as text, or null when there is none or storage is blocked. */
export function readCachedLayoutText(key: GalaxyLayoutKey): string | null {
  try {
    return window.localStorage.getItem(storageKey(key));
  } catch {
    return null;
  }
}

function isVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

/** The layout in a stored entry, or null when the entry is missing or malformed. */
export function parseCachedLayout(text: string | null): CachedLayout | null {
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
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

function writtenAt(storage: Storage, key: string): number {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return parsed !== null &&
      typeof parsed === "object" &&
      "at" in parsed &&
      typeof parsed.at === "number"
      ? parsed.at
      : 0;
  } catch {
    return 0;
  }
}

/**
 * Removes an entry, ignoring a storage that refuses. The caller writes or
 * prunes layouts, which the next visit can recompute, so a refusal must not
 * stop it.
 */
function removeQuietly(storage: Storage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Nothing to do: the entry stays until a later write or sign-out.
  }
}

const listeners = new Set<() => void>();

/** Calls back when a layout is written here or in another tab. */
export function subscribeToCachedLayouts(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(STORAGE_PREFIX)) onChange();
  };
  listeners.add(onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Stores a layout written at `at` (epoch milliseconds), then removes the
 * oldest other entries so at most MAX_CACHED_LAYOUTS remain. Failures are not reported: the
 * page already has the layout, and the next visit computes it again.
 */
export function writeCachedLayout(
  key: GalaxyLayoutKey,
  layout: CachedLayout,
  at: number,
): void {
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return;
  }
  const own = storageKey(key);
  const text = JSON.stringify({
    signature: layout.signature,
    positions: [...layout.positions],
    at,
  });
  try {
    storage.setItem(own, text);
  } catch {
    // Most likely the quota. Layouts can be recomputed and drafts cannot, so
    // free the space the other layouts hold and try once more.
    for (const other of galaxyKeys(storage)) {
      if (other !== own) removeQuietly(storage, other);
    }
    try {
      storage.setItem(own, text);
    } catch {
      return;
    }
  }
  const othersByAge = galaxyKeys(storage)
    .filter((k) => k !== own)
    .map((k) => ({ key: k, at: writtenAt(storage, k) }))
    .sort((a, b) => b.at - a.at);
  for (const { key: stale } of othersByAge.slice(MAX_CACHED_LAYOUTS - 1)) {
    removeQuietly(storage, stale);
  }
  for (const listener of listeners) listener();
}

/** Removes every cached galaxy layout, for signing out. */
export function forgetGalaxyLayouts(): void {
  try {
    const storage = window.localStorage;
    for (const key of galaxyKeys(storage)) storage.removeItem(key);
  } catch {
    // Storage can be unavailable; signing out still completes.
  }
}
