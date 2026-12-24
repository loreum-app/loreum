import type { KnowledgeGrant, KnowledgeKind } from "@loreum/types";
import { ApiError } from "@/lib/api";
import {
  getKnowledge,
  patchKnowledge,
  recipientKey,
  type GrantsChange,
  type RecipientDraft,
} from "@/lib/knowledge";

export type SavedGrants =
  | { state: "loading" }
  | { state: "loaded"; grants: KnowledgeGrant[] }
  /** The server doesn't keep grants for this record. */
  | { state: "unavailable" }
  | { state: "failed"; message: string };

export interface KnowledgeStoreState {
  /** The grants as last read from the server. */
  saved: SavedGrants;
  /** The author's change until it is saved. */
  unsaved: GrantsChange | null;
  /** Why the last save failed. */
  error: string | null;
}

/** Who knows one thing: its saved grants, and a queue that saves changes. */
export interface KnowledgeStore {
  getState: () => KnowledgeStoreState;
  /** Returns a function that stops it. */
  subscribe: (listener: () => void) => () => void;
  /** Reads the grants, showing those it has meanwhile. */
  load: () => Promise<void>;
  /** Reads the grants again if they were read before. */
  refresh: () => Promise<void>;
  /** Saves the whole change from the saved grants at once. */
  change: (change: GrantsChange | null) => void;
  retry: () => void;
  discard: () => void;
}

function problem(action: string, err: unknown): string {
  return err instanceof ApiError
    ? `Couldn't ${action} who knows this: ${err.message}`
    : `Couldn't ${action} who knows this. Check your connection.`;
}

/**
 * `next`, which also takes back what `sent` changed and `next` no longer
 * does. A request that was sent may have been saved, so leaving a recipient
 * out of the next one would keep the earlier choice.
 */
function takingBack(
  sent: GrantsChange,
  next: GrantsChange | null,
  saved: readonly KnowledgeGrant[],
): GrantsChange | null {
  const mentioned = new Set(
    [...(next?.set ?? []), ...(next?.remove ?? [])].map(recipientKey),
  );
  const dropped = [...sent.set, ...sent.remove].filter(
    (recipient) => !mentioned.has(recipientKey(recipient)),
  );
  if (dropped.length === 0) return next;
  const result: GrantsChange = {
    set: [...(next?.set ?? [])],
    remove: [...(next?.remove ?? [])],
  };
  for (const { audience, character, member } of dropped) {
    const recipient: RecipientDraft = { audience, character, member };
    const stored = saved.find(
      (grant) => recipientKey(grant) === recipientKey(recipient),
    );
    if (stored) result.set.push(stored);
    else result.remove.push(recipient);
  }
  return result;
}

/**
 * Keeps who knows one thing, for as many controls as show it. One save runs
 * at a time, and a change made meanwhile is saved after it. A change that
 * couldn't be saved stays until it is saved again or discarded, also while no
 * control shows it.
 */
export function createKnowledgeStore(
  projectSlug: string,
  kind: KnowledgeKind,
  id: string,
): KnowledgeStore {
  let state: KnowledgeStoreState = {
    saved: { state: "loading" },
    unsaved: null,
    error: null,
  };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<KnowledgeStoreState>) => {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  };
  let saving = false;
  /** The last change sent, until the server has said what is stored. */
  let unconfirmed: GrantsChange | null = null;
  /** Only the newest read is used, and none that a save overtook. */
  let reads = 0;

  const load = async () => {
    // A save answers with the grants itself.
    if (saving) return;
    const read = ++reads;
    if (state.saved.state !== "loaded") update({ saved: { state: "loading" } });
    try {
      const { grants } = await getKnowledge(projectSlug, kind, id);
      if (read === reads) update({ saved: { state: "loaded", grants } });
    } catch (err) {
      if (read !== reads || state.saved.state === "loaded") return;
      update({
        saved:
          err instanceof ApiError && err.status === 404
            ? { state: "unavailable" }
            : { state: "failed", message: problem("load", err) },
      });
    }
  };

  const save = async () => {
    if (saving) return;
    saving = true;
    reads += 1;
    update({ error: null });
    try {
      while (state.unsaved) {
        const sent = state.unsaved;
        unconfirmed = sent;
        const { grants } = await patchKnowledge(projectSlug, kind, id, sent);
        const saved: SavedGrants = { state: "loaded", grants };
        if (state.unsaved === sent) update({ saved, unsaved: null });
        else update({ saved });
      }
      unconfirmed = null;
    } catch (err) {
      if (state.unsaved) update({ error: problem("save", err) });
    } finally {
      saving = false;
    }
    // Discarded while its request was failing: it may have been saved.
    if (unconfirmed && !state.unsaved) {
      unconfirmed = null;
      void load();
    }
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load,
    refresh: async () => {
      if (state.saved.state === "loaded") await load();
    },
    change: (change) => {
      const grants = state.saved.state === "loaded" ? state.saved.grants : [];
      const unsaved = unconfirmed
        ? takingBack(unconfirmed, change, grants)
        : change;
      update({ unsaved, error: null });
      if (unsaved) void save();
    },
    retry: () => void save(),
    discard: () => {
      update({ unsaved: null, error: null });
      if (unconfirmed && !saving) {
        unconfirmed = null;
        void load();
      }
    },
  };
}
