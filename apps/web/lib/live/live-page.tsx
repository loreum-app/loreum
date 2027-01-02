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
import { flushSync } from "react-dom";
import type {
  ChangedMeanwhileResponse,
  CollabModel,
  CollabPageKind,
  CollabPerson,
  ExpectsValues,
} from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { useAccessEnded, useCheckAccess } from "@/lib/access-watch";
import { useMembership } from "@/lib/membership-context";
import { useCanAuthor, useOpenProject } from "@/lib/project-context";
import { keepPlace } from "./keep-place";
import type { LiveConnection, LiveRooms } from "./live-connection";
import { OpenSections } from "./open-sections";
import { PageReloader, type ReloadedPage } from "./page-reloader";

/*
 * Pages that stay up to date while they are open: they load again when the
 * server says that something changed, show who else has the record open, and
 * save only over the values that the person was shown. All of it needs the
 * server to have live updates turned on, which it says on the project;
 * otherwise a page behaves as if none of this were here.
 */

/**
 * Whether pages of the open world stay up to date by themselves. False
 * outside a world's workspace, so shared components can ask without one.
 */
export function useLiveUpdates(): boolean {
  return useOpenProject()?.liveUpdates === true;
}

/** A save the server refused because a value it shows was changed meanwhile. */
export function isChangedMeanwhile(error: unknown): error is ApiError {
  return (
    error instanceof ApiError &&
    error.status === 409 &&
    (error.body as Partial<ChangedMeanwhileResponse> | null)?.error ===
      "changed_meanwhile"
  );
}

/** The same refusal, for a page that already shows the newer values. */
export function changedMeanwhile(): ApiError {
  return new ApiError(
    409,
    { error: "changed_meanwhile" } satisfies Partial<ChangedMeanwhileResponse>,
    "Someone else changed this since you opened it, so nothing was saved. Check your changes and save again.",
  );
}

const NOBODY: CollabPerson[] = [];

/** Joins the rooms while they are given, and says who is in the record's. */
function useRooms(
  rooms: LiveRooms | null,
  changed: (texts?: string[]) => void,
): Pick<LivePage, "people" | "beginEditing"> {
  const [people, setPeople] = useState(NOBODY);
  const connection = useRef<LiveConnection | null>(null);
  const editors = useRef(0);
  const checkAccess = useCheckAccess();
  const on = useRef({ changed, checkAccess });
  useEffect(() => {
    on.current = { changed, checkAccess };
  }, [changed, checkAccess]);

  // The rooms by value: a page builds the object on every render.
  const key = rooms === null ? null : JSON.stringify(rooms);
  useEffect(() => {
    if (key === null) return;
    let left = false;
    // Loaded only where it is used: the connection brings its libraries.
    void import("./live-connection").then(({ LiveConnection }) => {
      if (left) return;
      connection.current = new LiveConnection(JSON.parse(key) as LiveRooms, {
        changed: (texts) => on.current.changed(texts),
        people: setPeople,
        accessChanged: () => void on.current.checkAccess(),
      });
      connection.current.setEditing(editors.current > 0);
    });
    return () => {
      left = true;
      connection.current?.close();
      connection.current = null;
      setPeople(NOBODY);
    };
  }, [key]);

  const beginEditing = useCallback(() => {
    const count = (by: number) => {
      editors.current += by;
      connection.current?.setEditing(editors.current > 0);
    };
    count(1);
    return () => count(-1);
  }, []);

  return { people, beginEditing };
}

export interface LivePage {
  /** Whether the page stays up to date. */
  live: boolean;
  /** Everyone who has the record open, this tab included. */
  people: CollabPerson[];
  /** Says that a form or text is open, until the returned function is called. */
  beginEditing: () => () => void;
  /**
   * A player can't open the page any more: its record was deleted or hidden
   * while it was open. The page then shows what it shows for one that never
   * existed.
   */
  hidden: boolean;
  /** The record was deleted while an author had it open. */
  deleted: boolean;
  /**
   * Sends an update that is saved only if the values it replaces are still
   * those the page shows. `body` gets `expected` for that. When one changed
   * meanwhile, the page shows the new values and this rejects with the
   * refusal (see isChangedMeanwhile).
   */
  save: <R>(
    body: Record<string, unknown>,
    send: (body: Record<string, unknown> & ExpectsValues) => Promise<R>,
  ) => Promise<R>;
}

interface LivePageOptions<T> extends Omit<
  ReloadedPage<T>,
  "hold" | "id" | "showsTexts"
> {
  /**
   * False for an authors' page without the texts that are written together,
   * which then isn't read again for them.
   */
  showsTexts?: boolean;
  /**
   * The page a player has open. Players hear only of these; without it only
   * authors' pages stay up to date.
   */
  page?: { kind: CollabPageKind; id?: string };
  /** The record on the page, for who else has it open. */
  record?: { model: CollabModel; id: string };
  /** The record that `save` updates. */
  saved?: Record<string, unknown> | null;
  /**
   * What a field of an update is called in the record, where the two names
   * differ, or null for one that the record doesn't show.
   */
  names?: Record<string, string | null>;
  hold?: boolean;
}

export function useLivePage<T>(options: LivePageOptions<T>): LivePage {
  const { page, record, shown, hold = false } = options;
  const id = record?.id ?? page?.id;
  const project = useOpenProject();
  const membership = useMembership();
  const canAuthor = useCanAuthor();
  // An author who views the world as a player still has an author's stream.
  const isPlayer =
    membership?.role === "PLAYER" && membership.viewingAs == null;
  const live =
    project?.liveUpdates === true && (!isPlayer || page !== undefined);

  const [gone, setGone] = useState(false);
  const checkAccess = useCheckAccess();
  const accessEnded = useAccessEnded();
  // The two overviews show names, dates, and summaries.
  const showsTexts =
    options.showsTexts ??
    (page?.kind !== "Timeline" && page?.kind !== "Relationships");
  const latest = useRef({ ...options, id, hold, showsTexts, checkAccess });
  useEffect(() => {
    latest.current = { ...options, id, hold, showsTexts, checkAccess };
  });
  const reloader = useRef<PageReloader<T> | null>(null);
  useEffect(() => {
    let goneNow = false;
    const started = new PageReloader<T>(
      () => ({
        ...latest.current,
        show: (next) =>
          keepPlace(() => flushSync(() => latest.current.show(next))),
      }),
      (isGone) => {
        goneNow = isGone;
        if (!isGone) return setGone(false);
        // The whole world can be gone for this person, which the workspace
        // says instead.
        void latest.current.checkAccess().then(() => setGone(goneNow));
      },
    );
    started.start();
    reloader.current = started;
    return () => started.stop();
  }, []);
  useEffect(() => {
    if (!hold) void reloader.current?.resume();
  }, [hold]);
  const changed = useCallback(
    (texts?: string[]) =>
      void (texts
        ? reloader.current?.textsChanged(texts)
        : reloader.current?.changed()),
    [],
  );

  const rooms: LiveRooms | null =
    live && shown !== null
      ? {
          projectSlug: project.slug,
          page: isPlayer ? { page } : {},
          ...(canAuthor && record && { record }),
        }
      : null;
  const { people, beginEditing } = useRooms(rooms, changed);

  const save = useCallback<LivePage["save"]>(
    async (body, send) => {
      const { saved, names } = latest.current;
      if (!live || !saved) return send(body);
      try {
        return await send({ ...body, ...expectedFor(body, saved, names) });
      } catch (error) {
        if (!isChangedMeanwhile(error)) throw error;
        // The form merges with what the page shows, so that comes first.
        await reloader.current?.changed();
        throw error;
      }
    },
    [live],
  );

  return useMemo(
    () => ({
      live,
      people,
      beginEditing,
      hidden: gone && isPlayer && !accessEnded,
      deleted: gone && !isPlayer && !accessEnded,
      save,
    }),
    [live, people, beginEditing, gone, isPlayer, accessEnded, save],
  );
}

/** The values of the record that an update replaces, as they were shown. */
export function expectedFor(
  body: Record<string, unknown>,
  saved: Record<string, unknown>,
  names: Record<string, string | null> = {},
): ExpectsValues {
  const expected: Record<string, unknown> = {};
  for (const field of Object.keys(body)) {
    const name = names[field] === undefined ? field : names[field];
    if (name !== null && saved[name] !== undefined)
      expected[name] = replacedBy(field, body[field], saved[name]);
  }
  return Object.keys(expected).length > 0 ? { expected } : {};
}

/** The objects of an update that keep the values it leaves out. */
const PARTIAL_OBJECTS = new Set([
  "character",
  "location",
  "organization",
  "item",
  "customFields",
  "fields",
]);

/** What an update of one field replaces of its value. */
function replacedBy(field: string, update: unknown, stored: unknown): unknown {
  if (!PARTIAL_OBJECTS.has(field) || !isObject(update) || !isObject(stored))
    return stored;
  return Object.fromEntries(
    Object.keys(update).map((key) => [
      key,
      replacedBy(key, update[key], stored[key] ?? null),
    ]),
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Who else has a record open whose page has a connection of its own, such as
 * an event in a dialog over the timeline. Null for a record that isn't stored
 * yet.
 */
export function useRecordPresence(
  record: { model: CollabModel; id: string } | null,
): Pick<LivePage, "people" | "beginEditing"> {
  const project = useOpenProject();
  const canAuthor = useCanAuthor();
  return useRooms(
    project?.liveUpdates && canAuthor && record
      ? { projectSlug: project.slug, record }
      : null,
    NOTHING,
  );
}

const NOTHING = () => {};

/**
 * Loads the record at a page's address, whose slug follows the record's name.
 * After someone else renames the record the page keeps its address, and the
 * record is still found where it is now.
 */
export function useLoadBySlug<T extends { id: string; slug: string }>(
  /** The path that lists the records; each is read below it, by slug. */
  list: string,
  slug: string,
  /** Reads the list, when that path doesn't have it. Keep it stable. */
  readList?: () => Promise<{ id: string; slug: string }[]>,
): () => Promise<T> {
  return useLoadOfRecord<T>(list, slug, itself, { readList });
}

interface Addressed {
  id: string;
  slug: string;
}
const itself = <T,>(record: T) => record;

/** The same for a page that is read at a path below the record's address. */
export function useLoadOfRecord<T>(
  list: string,
  slug: string,
  /** The record that an answer is about. Keep it stable. */
  recordOf: (answer: T) => Addressed,
  {
    below = "",
    readList,
  }: {
    /** The path after the record's address, such as "/grid". */
    below?: string;
    readList?: () => Promise<Addressed[]>;
  } = {},
): () => Promise<T> {
  const found = useRef<{ address: string; id: string; slug: string } | null>(
    null,
  );
  return useCallback(async () => {
    const address = `${list}/${slug}`;
    const last = found.current?.address === address ? found.current : null;
    const answer = last
      ? await loadAtItsAddress<T>(list, last.slug, last.id, below, readList)
      : await api<T>(`${address}${below}`);
    const record = recordOf(answer);
    found.current = { address, id: record.id, slug: record.slug };
    return answer;
  }, [list, slug, recordOf, below, readList]);
}

/**
 * Reads a record again. After a rename its old address leads nowhere, so the
 * list says where it is now. Rejects with the 404 when the list doesn't have
 * it either.
 */
async function loadAtItsAddress<T>(
  list: string,
  slug: string,
  id: string,
  below: string,
  readList = () => api<{ id: string; slug: string }[]>(list),
): Promise<T> {
  try {
    return await api<T>(`${list}/${slug}${below}`);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
    const records = await readList();
    const moved = records.find((record) => record.id === id);
    if (!moved || moved.slug === slug) throw error;
    return api<T>(`${list}/${moved.slug}${below}`);
  }
}

// ── For the parts of the page ──

/** The record that a part of a page belongs to. */
export interface LiveRecordAddress {
  projectSlug: string;
  /** What its history calls it. */
  model: string;
  id: string;
}

interface LivePart {
  live: boolean;
  record: LiveRecordAddress | null;
  beginEditing: () => () => void;
}

const LivePartContext = createContext<LivePart>({
  live: false,
  record: null,
  beginEditing: () => NOTHING,
});

/**
 * Tells the forms and texts inside it about the record they are part of, and
 * keeps them to one open at a time.
 */
export function LiveParts({
  live,
  model,
  id,
  beginEditing,
  children,
}: Pick<LivePart, "live" | "beginEditing"> & {
  model: string;
  id: string;
  children: React.ReactNode;
}) {
  const projectSlug = useOpenProject()?.slug;
  const part = useMemo(
    () => ({
      live,
      record: projectSlug ? { projectSlug, model, id } : null,
      beginEditing,
    }),
    [live, projectSlug, model, id, beginEditing],
  );
  return (
    <LivePartContext.Provider value={part}>
      <OpenSections>{children}</OpenSections>
    </LivePartContext.Provider>
  );
}

/** Whether the part is on a page that stays up to date. */
export function useIsLive(): boolean {
  return useContext(LivePartContext).live;
}

/** The record the part belongs to, on a page that says so. */
export function useLiveRecord(): LiveRecordAddress | null {
  return useContext(LivePartContext).record;
}

/** Tells the others on the page's record while `editing` is true. */
export function useTellEditing(editing: boolean): void {
  const { beginEditing } = useContext(LivePartContext);
  useEffect(() => {
    if (editing) return beginEditing();
  }, [editing, beginEditing]);
}
