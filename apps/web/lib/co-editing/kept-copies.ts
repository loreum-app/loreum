import type { CollabModel } from "@loreum/types";

/*
 * Copies of texts being written together, kept in this browser (IndexedDB)
 * while they hold changes that the server hasn't saved. They bring words back
 * after a crash or a closed tab, and hold secret sections, so:
 *
 * - a copy belongs to the account that typed it, and no other account is ever
 *   shown it;
 * - signing out deletes the account's copies, in every tab;
 * - a copy is deleted as soon as the server has everything in it.
 *
 * This module doesn't load Yjs, because the sign-out question on every page
 * uses it. IndexedDB can be missing or full; keepCopy then says so, and the
 * editor tells its author.
 */

/** A text that is written together, and where its page is. */
export interface TextPlace {
  projectSlug: string;
  projectId: string;
  model: CollabModel;
  /** The record's id. */
  id: string;
  field: string;
  /** What the text is called to its authors, such as "Tides: article". */
  label: string;
  /** The page where the text is edited. */
  href: string;
}

export interface KeptCopy {
  /** The editor that keeps it; the copy's key. */
  editor: string;
  userId: string;
  place: TextPlace;
  /**
   * The document the changes were made in (CollabTicket.epoch), or null when
   * they can't be merged into any and are only there to be copied.
   */
  epoch: string | null;
  /** The document as a Yjs update. */
  state: Uint8Array;
  /**
   * The whole text as its author typed it, when it couldn't be written into
   * the document, as with Markdown that is too complex.
   */
  words?: string;
  /** When the copy was made, in milliseconds. */
  at: number;
}

const DATABASE = "loreum-co-editing";
const COPIES = "copies";
const BY_USER = "userId";

export const COPY_TIMES = {
  /**
   * How long to wait for the browser's database, which can stay silent. Then
   * it counts as missing: signing out and opening a text wait for it.
   */
  answerMs: 3000,
};

/** Rejects when `work` doesn't settle in time. The work itself goes on. */
function answered<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const silence = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("The browser's database doesn't answer")),
      COPY_TIMES.answerMs,
    );
  });
  return Promise.race([work, silence]).finally(() => clearTimeout(timer));
}

let database: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    // Another tab holds an earlier version open.
    request.onblocked = () =>
      reject(new Error("The browser's database is in use"));
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(COPIES, {
        keyPath: "editor",
      });
      store.createIndex(BY_USER, BY_USER);
    };
    request.onsuccess = () => {
      const opened = request.result;
      // Another tab may upgrade or delete the database, and the browser may
      // close it. The next use opens it again.
      const forget = () => {
        database = null;
      };
      opened.onversionchange = () => {
        opened.close();
        forget();
      };
      opened.onclose = forget;
      resolve(opened);
    };
    request.onerror = () => reject(request.error);
  }).catch((error: unknown) => {
    database = null;
    throw error;
  });
  return database;
}

/**
 * Runs `work` in one transaction, and resolves once it is committed. Rejects
 * when the database can't be used or doesn't answer.
 */
function inStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return answered(runInStore(mode, work));
}

async function runInStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const opened = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = opened.transaction(COPIES, mode);
    const request = work(transaction.objectStore(COPIES));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

/** Stores a copy in place of the editor's last one. False when it can't. */
export async function keepCopy(copy: KeptCopy): Promise<boolean> {
  try {
    await inStore("readwrite", (store) => store.put(copy));
    announce({ type: "changed" });
    return true;
  } catch {
    return false;
  }
}

/** Deletes an editor's copy. */
export async function dropCopy(editor: string): Promise<void> {
  try {
    await inStore("readwrite", (store) => store.delete(editor));
    announce({ type: "changed" });
  } catch {
    // Without a database there is no copy.
  }
}

async function copiesOf(userId: string): Promise<KeptCopy[]> {
  try {
    return await inStore<KeptCopy[]>("readonly", (store) =>
      store.index(BY_USER).getAll(userId),
    );
  } catch {
    return [];
  }
}

/** The account's copies whose editor is no longer open in any tab. */
export async function leftCopies(userId: string): Promise<KeptCopy[]> {
  const copies = await copiesOf(userId);
  if (copies.length === 0) return [];
  const open = await openEditorIds();
  return copies
    .filter(({ editor }) => !open.has(editor))
    .sort((a, b) => a.at - b.at);
}

// ── Texts whose copies an editor deals with ──

const dealtWith: TextPlace[] = [];

export function isSameText(a: TextPlace, b: TextPlace): boolean {
  return a.model === b.model && a.id === b.id && a.field === b.field;
}

/**
 * Says that an editor on this page saves or shows the text's copies, until the
 * returned function is called. Nothing else on the page offers them then.
 */
export function dealWithCopiesOf(place: TextPlace): () => void {
  dealtWith.push(place);
  tellListeners();
  return () => {
    const at = dealtWith.indexOf(place);
    if (at === -1) return;
    dealtWith.splice(at, 1);
    tellListeners();
  };
}

export function hasEditorFor(place: TextPlace): boolean {
  return dealtWith.some((other) => isSameText(other, place));
}

// ── Editors that are open ──

/** An editor in this tab, as signing out needs to know it. */
export interface OpenEditor {
  userId: string;
  hasUnsavedChanges: () => boolean;
  /** Stops writing and showing the text. */
  forget: () => void;
}

const LOCK_PREFIX = "loreum-co-editing:";
const openHere = new Map<string, OpenEditor>();

/**
 * Marks an editor as open until the returned function is called. Other tabs
 * see it by a Web Lock, which the browser releases when the tab closes or
 * crashes.
 */
export function markOpen(id: string, editor: OpenEditor): () => void {
  // Another tab says by it that the account signed out.
  openChannel();
  openHere.set(id, editor);
  let release = () => {};
  const closed = new Promise<void>((resolve) => {
    release = resolve;
  });
  void navigator.locks?.request(LOCK_PREFIX + id, () => closed);
  return () => {
    openHere.delete(id);
    release();
  };
}

async function openEditorIds(): Promise<Set<string>> {
  const { held = [] } = (await navigator.locks?.query()) ?? {};
  return new Set([
    ...openHere.keys(),
    ...held.flatMap(({ name }) =>
      name?.startsWith(LOCK_PREFIX) ? name.slice(LOCK_PREFIX.length) : [],
    ),
  ]);
}

/** How many texts have changes of this account that the server hasn't saved. */
export async function countUnsavedTexts(userId: string): Promise<number> {
  const editors = new Set((await copiesOf(userId)).map(({ editor }) => editor));
  for (const [id, editor] of openHere)
    if (editor.userId === userId && editor.hasUnsavedChanges()) editors.add(id);
  return editors.size;
}

/**
 * Deletes the account's copies and closes its texts, in every tab. Signing
 * out calls it.
 */
export async function forgetCopies(userId: string): Promise<void> {
  closeEditorsOf(userId);
  announce({ type: "forget", userId });
  await deleteCopiesOf(userId);
}

function closeEditorsOf(userId: string): void {
  for (const editor of [...openHere.values()])
    if (editor.userId === userId) editor.forget();
}

async function deleteCopiesOf(userId: string): Promise<void> {
  try {
    await inStore("readwrite", (store) => {
      const request = store.index(BY_USER).openKeyCursor(userId);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        cursor.continue();
      };
      return request;
    });
    announce({ type: "changed" });
  } catch {
    // Without a database there are no copies.
  }
}

// ── News between tabs ──

type News = { type: "changed" } | { type: "forget"; userId: string };

const listeners = new Set<() => void>();
let channel: BroadcastChannel | null = null;

function openChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!channel) {
    channel = new BroadcastChannel(DATABASE);
    channel.onmessage = ({ data }: MessageEvent<News>) => {
      if (data.type === "forget") {
        closeEditorsOf(data.userId);
        // This tab may have been storing a copy when the other deleted them.
        void deleteCopiesOf(data.userId);
      } else tellListeners();
    };
  }
  return channel;
}

function tellListeners(): void {
  for (const listener of [...listeners]) listener();
}

function announce(news: News): void {
  openChannel()?.postMessage(news);
  if (news.type === "changed") tellListeners();
}

/** Calls `listener` when a copy was stored or deleted in any tab. */
export function onCopiesChange(listener: () => void): () => void {
  openChannel();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
