"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { MyWorldMembership, Project, SharedWorld } from "@loreum/types";
import { api, ApiError, onWorldRefusal } from "@/lib/api";
import { membershipCanAuthor } from "@/lib/membership-context";
import { hasUnsavedChanges } from "@/lib/unsaved-changes";
import { viewAsMemberId } from "@/lib/view-as";

/*
 * Notices that the person's access to the open world changed while they had
 * it open: the owner removed them or changed their role, the owner's plan
 * lapsed or came back, or the world was deleted or got another address.
 *
 * The page stays as it is when something on it could be lost, and says what
 * happened, so that nobody's unsaved words vanish with their access.
 */

export type AccessChange =
  /** They may no longer open the world, or it is gone. */
  | { kind: "ended" }
  /** The world is at another address, which a rename gives it. */
  | { kind: "moved"; slug: string }
  /** They may do other things in it than the page offers. */
  | { kind: "changed" };

interface OpenWorld {
  project: Project;
  membership: MyWorldMembership | null;
}

interface AccessWatch {
  /** Null while the workspace shows the access they have. */
  change: AccessChange | null;
  /** Asks the API what the person may still do in the open world. */
  check: () => Promise<void>;
}

const Watch = createContext<AccessWatch>({
  change: null,
  check: () => Promise.resolve(),
});

export const AccessWatchProvider = Watch.Provider;

export function useCheckAccess(): () => Promise<void> {
  return useContext(Watch).check;
}

/** Whether they can no longer read the world at the page's address. */
export function useAccessEnded(): boolean {
  const { change } = useContext(Watch);
  return change !== null && change.kind !== "changed";
}

export function useAccessWatch(
  /** What the workspace was opened with, or null until it has loaded. */
  open: OpenWorld | null,
  /** Shows the world with the access they have now. */
  show: (now: OpenWorld) => void,
): AccessWatch {
  const [change, setChange] = useState<AccessChange | null>(null);
  const latest = useRef({ open, show });
  useEffect(() => {
    latest.current = { open, show };
  });

  const running = useRef<Promise<void> | null>(null);
  const check = useCallback((): Promise<void> => {
    running.current ??= (async () => {
      const { open: shown } = latest.current;
      // A preview has the player's access, and ends by itself.
      if (!shown || viewAsMemberId(shown.project.slug) !== null) return;
      const now = await readAccess(shown.project);
      // Another world was opened meanwhile.
      if (latest.current.open?.project.id !== shown.project.id) return;
      if (now === "unknown") return;
      if ("kind" in now) setChange(now);
      else if (sameAccess(shown, now)) setChange(null);
      else if ((canAuthor(shown) && !canAuthor(now)) || hasUnsavedChanges())
        setChange({ kind: "changed" });
      else {
        setChange(null);
        latest.current.show(now);
      }
    })().finally(() => {
      running.current = null;
    });
    return running.current;
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    const stopListening = onWorldRefusal(() => void check());
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      stopListening();
    };
  }, [check]);

  return useMemo(() => ({ change, check }), [change, check]);
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof ApiError && (error.status === 403 || error.status === 404)
  );
}

/** The access they have now, or "unknown" when the API doesn't say. */
async function readAccess({
  id,
  slug,
}: Project): Promise<OpenWorld | AccessChange | "unknown"> {
  const world = `/projects/${encodeURIComponent(slug)}`;
  const [project, membership] = await Promise.allSettled([
    api<Project>(world),
    api<MyWorldMembership>(`${world}/members/me`),
  ]);
  // The slug of a renamed world can belong to another one by now.
  if (
    project.status === "rejected"
      ? isMissing(project.reason)
      : project.value.id !== id
  )
    return whereIsIt(id);
  if (project.status === "rejected") return "unknown";
  if (membership.status === "fulfilled")
    return { project: project.value, membership: membership.value };
  return isMissing(membership.reason)
    ? { project: project.value, membership: null }
    : "unknown";
}

async function whereIsIt(id: string): Promise<AccessChange | "unknown"> {
  try {
    const worlds = await Promise.all([
      api<Project[]>("/projects"),
      api<SharedWorld[]>("/memberships"),
    ]);
    const world = worlds.flat().find((other) => other.id === id);
    return world ? { kind: "moved", slug: world.slug } : { kind: "ended" };
  } catch {
    return "unknown";
  }
}

function canAuthor({ project, membership }: OpenWorld): boolean {
  return (
    project.readOnlySince === null &&
    (membership === null || membershipCanAuthor(membership))
  );
}

function sameAccess(a: OpenWorld, b: OpenWorld): boolean {
  return accessKey(a) === accessKey(b);
}

/** Everything that decides what the workspace offers. */
function accessKey({ project, membership }: OpenWorld): string {
  return JSON.stringify([
    project.readOnlySince !== null,
    membership && [
      membership.role,
      membership.isAdmin,
      membership.status,
      membership.abilities.comment,
      membership.abilities.partyNotes,
      membership.abilities.connectAi,
      membership.characters.map(({ id }) => id).sort(),
    ],
  ]);
}
