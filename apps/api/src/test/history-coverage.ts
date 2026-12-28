import { AsyncLocalStorage } from "async_hooks";
import { isDeepStrictEqual } from "util";
import pg from "pg";
import type { NextFunction, Request, Response } from "express";
import type { ReversedRows } from "../audit/history-rows";
import type { recordedTables } from "../audit/record-snapshot";
import { isTestDatabaseUrl } from "./db-guard";

/*
 * Finds changes to a world that its history doesn't hold. Triggers note each
 * changed row (see history-coverage-triggers.ts), and after every test:
 *
 * - taking back the entries of a transaction, row by row, must give the rows as
 *   they were before it;
 * - a request that changes a recorded row must write an entry, or say that the
 *   world's history has a gap (see markHistoryIncomplete).
 */

type Row = Record<string, unknown>;

const ENTRIES = "ledger_entries";

interface ChangedRow {
  id: string;
  xact: string;
  request: string | null;
  name: string;
  old: Row | null;
  new: Row | null;
}

interface CoverageState {
  /** The request a query belongs to, as "PATCH /v1/...". */
  requests: AsyncLocalStorage<string>;
  /** Whether a query was sent since the last check. */
  queried: boolean;
  problems: string[];
  incompleteAllowed: boolean;
  client?: pg.Client;
}

// Kept on the process, like overlapping-query-guard.ts: Vitest may evaluate
// this module again while pg stays the same.
const stateKey = Symbol.for("loreum.historyCoverage");
const processState = globalThis as { [stateKey]?: CoverageState };

// The words of story_fact_uses, which a restore writes again (see refreshWords).
// Renaming a fact changes them in records that get no entry.
const FACT_WORDS = ["onlyIf", "makesTrue"];

/**
 * Columns that history leaves out on purpose. A restore keeps the values of a
 * world's settings.
 */
const UNRECORDED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  projects: [
    "usePronouns",
    "theme",
    "kind",
    "playersSeePartySheets",
    "playersSeeNpcSheets",
    "playersSeeStoryboard",
    "hiddenRecordCount",
    "grandfathered",
    "readOnlySince",
    "historyCompleteFrom",
    "restoringUntil",
  ],
  // Never goes back to false: the words ": no" have been given out since.
  story_facts: ["saidNo"],
  quest_nodes: FACT_WORDS,
  quest_paths: FACT_WORDS,
  conversation_lines: FACT_WORDS,
};

/** Columns no table's entry holds. */
const UNRECORDED_EVERYWHERE: readonly string[] = [
  "updatedAt",
  // The entry's own world.
  "projectId",
  // Left from the first search, and never written.
  "searchVector",
];

// Worked out from the slugs that a restore changes.
const DERIVED_TABLES: readonly string[] = ["entity_former_slugs"];

/** Tells the triggers which request a statement belongs to. */
export function installHistoryCoverage(): void {
  if (processState[stateKey]) return;
  const state: CoverageState = (processState[stateKey] = {
    requests: new AsyncLocalStorage(),
    queried: false,
    problems: [],
    incompleteAllowed: false,
  });
  const told = new WeakMap<pg.Client, string>();
  const inTransaction = new WeakSet<pg.Client>();
  const send = pg.Client.prototype.query;
  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    if (this === state.client) return Reflect.apply(send, this, args);
    state.queried = true;
    const [query] = args as [string | { text?: string } | null];
    const text = (typeof query === "string" ? query : query?.text) ?? "";
    const request = state.requests.getStore() ?? "";
    const mustTell =
      !inTransaction.has(this) &&
      !/^\s*SELECT/i.test(text) &&
      (told.get(this) ?? "") !== request;
    if (/^\s*BEGIN/i.test(text)) inTransaction.add(this);
    if (/^\s*(COMMIT|ROLLBACK)(?!\s+TO)/i.test(text)) {
      inTransaction.delete(this);
    }
    if (!mustTell) return Reflect.apply(send, this, args) as unknown;
    told.set(this, request);
    const tell = Reflect.apply(send, this, [
      "SELECT set_config('history_check.request', $1, false)",
      [request],
    ]) as unknown as Promise<unknown>;
    return tell.then(() => Reflect.apply(send, this, args) as unknown);
  } as typeof send;
  // A query that waits for a free connection is sent by the request that
  // frees one, and still belongs to its own.
  const connect = pg.Pool.prototype.connect;
  pg.Pool.prototype.connect = function (this: pg.Pool, ...args: unknown[]) {
    const bound = args.map((arg) =>
      typeof arg === "function"
        ? AsyncLocalStorage.bind(arg as (...results: unknown[]) => unknown)
        : arg,
    );
    return Reflect.apply(connect, this, bound) as unknown;
  } as typeof connect;
}

/** Express middleware for the app under test. */
export function noteRequest(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const state = processState[stateKey];
  if (!state) return next();
  state.requests.run(`${req.method} ${req.path}`, next);
}

/**
 * For a test whose entries don't hold every row as it was: it writes them as an
 * earlier release did, or changes a row before the ledger reads it. Applies
 * until the test ends.
 */
export function allowIncompleteEntries(): void {
  processState[stateKey]!.incompleteAllowed = true;
}

/** Checks what changed since the last call, and keeps what it finds. */
export async function checkHistoryCoverage(): Promise<void> {
  const state = processState[stateKey];
  if (!state?.queried) return;
  const url = process.env.DATABASE_URL;
  if (!isTestDatabaseUrl(url)) return;
  state.queried = false;
  if (!state.client) {
    const client = new pg.Client({ connectionString: url });
    state.client = client;
    await client.connect();
  }
  state.problems.push(...(await problemsOf(state.client, state)));
}

/** What the checks since the last call found. */
export function takeHistoryProblems(): string[] {
  const state = processState[stateKey];
  if (!state) return [];
  state.incompleteAllowed = false;
  return state.problems.splice(0);
}

export async function closeHistoryCoverage(): Promise<void> {
  const state = processState[stateKey];
  const client = state?.client;
  if (!client) return;
  state.client = undefined;
  await client.end();
}

async function problemsOf(
  client: pg.Client,
  { incompleteAllowed }: CoverageState,
): Promise<string[]> {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
  const { rows: changes } = await client.query<ChangedRow>(
    `SELECT * FROM history_check.changed_rows ORDER BY id`,
  );
  const xacts = [...new Set(changes.map(({ xact }) => xact))];
  const { rows: entries } = await client.query<StoredEntry>(
    `SELECT operation::text, "targetModel", "targetId", "beforeData",
       "afterData", "restoreData", "replacedRows", "rowsVersion", "rowsXactId",
       "xactId", "lastChangedAt"
     FROM ledger_entries
     WHERE "xactId" = ANY($1::bigint[]) ORDER BY sequence DESC`,
    [xacts],
  );
  await client.query(
    `DELETE FROM history_check.changed_rows WHERE id = ANY($1::bigint[])`,
    [changes.map(({ id }) => id)],
  );
  await client.query("COMMIT");
  if (!changes.length) return [];

  // Loaded only when there is something to check: most unit tests never are.
  const { reversedRows } = await import("../audit/history-rows.js");
  const snapshots = await import("../audit/record-snapshot.js");
  const tables = new Map(
    snapshots.recordedTables().map((each) => [each.name, each]),
  );
  const problems: string[] = [];
  for (const xact of xacts) {
    const noted = changes.filter((change) => change.xact === xact);
    const own = noted.filter((change) => change.name !== ENTRIES);
    const added = noted.some(({ name, new: row }) => name === ENTRIES && row);
    const rewritten = noted.some(({ name, old }) => name === ENTRIES && old);
    const written = entries.filter((entry) => entry.xactId === xact);
    const { before, after } = statesOf(own, tables);
    const changed = [...before].filter(
      ([key, row]) => !sameRow(key, row, after.get(key) ?? null),
    );
    if (!changed.length) continue;
    const place = own[0]!.request ?? "a transaction outside a request";
    if (rewritten || hasKnownGap(own)) continue;
    if (!written.length) {
      const isGap = !own.every((change) => isForgotten(change));
      if (own[0]!.request && !added && isGap) {
        problems.push(
          `${place} changed ${changed.map(([key]) => key).join(", ")} without a history entry.`,
        );
      }
      continue;
    }
    // A sitting covers the transactions of all its saves.
    if (written.some((entry) => entry.lastChangedAt)) continue;
    if (incompleteAllowed) continue;
    const reversed = written.map((entry) =>
      reversedRows({
        ...entry,
        xactId: entry.xactId === null ? null : BigInt(entry.xactId),
        rowsXactId: entry.rowsXactId === null ? null : BigInt(entry.rowsXactId),
      }),
    );
    if (reversed.includes(null)) {
      problems.push(`${place} wrote an entry that isn't complete.`);
      continue;
    }
    const state = new Map(after);
    for (const rows of reversed) takeBack(state, rows!, [...tables.values()]);
    for (const [key, row] of before) {
      const found = state.get(key) ?? null;
      if (sameRow(key, row, found)) continue;
      const operations = written
        .map((entry) => `${entry.operation} ${entry.targetModel}`)
        .join(", ");
      problems.push(
        `${place} (${operations}): taking the entries back gives another ${key}.\n${difference(key, row, found)}`,
      );
    }
  }
  return problems;
}

interface StoredEntry {
  operation: string;
  targetModel: string;
  targetId: string;
  beforeData: unknown;
  afterData: unknown;
  restoreData: unknown;
  replacedRows: unknown;
  rowsVersion: number | null;
  rowsXactId: string | null;
  xactId: string | null;
  lastChangedAt: Date | null;
}

/** Rows by table and key, as Postgres writes them to JSON. */
export type StoredWorld = Map<string, Row | null>;

/** Takes one entry's changes back in `state`. */
export function takeBack(
  state: StoredWorld,
  { rows, added }: ReversedRows,
  tables: ReturnType<typeof recordedTables>,
): void {
  for (const { table, name, key } of tables) {
    for (const row of rows[table] ?? []) {
      const place = placeOf(name, key, row);
      state.set(place, { ...state.get(place), ...row });
    }
    for (const row of added[table] ?? []) {
      state.set(placeOf(name, key, row), null);
    }
  }
}

/** What differs between two states of a world, one line for each column. */
export function differences(was: StoredWorld, found: StoredWorld): string[] {
  return [...new Set([...was.keys(), ...found.keys()])].flatMap((place) => {
    if (DERIVED_TABLES.includes(tableOf(place))) return [];
    const a = was.get(place) ?? null;
    const b = found.get(place) ?? null;
    return sameRow(place, a, b) ? [] : [`${place}\n${difference(place, a, b)}`];
  });
}

/** The rows of a transaction before it and after it, by table and key. */
function statesOf(
  changes: ChangedRow[],
  tables: ReadonlyMap<string, { key: readonly string[] }>,
) {
  const before = new Map<string, Row | null>();
  const after = new Map<string, Row | null>();
  for (const change of changes) {
    const table = tables.get(change.name);
    if (!table) throw new Error(`${change.name} isn't a recorded table`);
    if (DERIVED_TABLES.includes(change.name)) continue;
    const row = change.new ?? change.old!;
    const place = placeOf(change.name, table.key, row);
    if (!before.has(place)) before.set(place, change.old);
    after.set(place, change.new);
  }
  return { before, after };
}

/**
 * Whether the row says what a member knew who was removed. A restore leaves
 * members as they are and doesn't share anything again.
 */
function isForgotten({ name, old, new: row }: ChangedRow): boolean {
  return name === "knowledge_grants" && row === null && old?.memberId != null;
}

/**
 * Whether the world is gone, or its history says that it has a gap. Saying so
 * again before there is another entry leaves its row as it was.
 */
function hasKnownGap(changes: ChangedRow[]): boolean {
  return changes.some(
    (change) =>
      change.name === "projects" &&
      change.old !== null &&
      (change.new === null ||
        change.new.historyCompleteFrom !== change.old.historyCompleteFrom ||
        isDeepStrictEqual(change.new, change.old)),
  );
}

/** Names a row for StoredWorld. */
export function placeOf(
  name: string,
  key: readonly string[],
  row: Row,
): string {
  return `${name} ${key.map((column) => String(row[column])).join("/")}`;
}

function tableOf(place: string): string {
  return place.slice(0, place.indexOf(" "));
}

function sameRow(place: string, a: Row | null, b: Row | null): boolean {
  return isDeepStrictEqual(comparable(place, a), comparable(place, b));
}

function comparable(place: string, row: Row | null): Row | null {
  if (!row) return null;
  const left = UNRECORDED_COLUMNS[tableOf(place)] ?? [];
  return Object.fromEntries(
    Object.entries(row)
      .filter(
        ([column]) =>
          !UNRECORDED_EVERYWHERE.includes(column) && !left.includes(column),
      )
      .map(([column, value]) => [column, asStored(value)]),
  );
}

/** Postgres writes a time into JSON without its zone, which is always UTC. */
function asStored(value: unknown): unknown {
  return typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z?$/.test(value)
    ? new Date(value.replace(/Z?$/, "Z")).toISOString()
    : value;
}

function difference(place: string, was: Row | null, found: Row | null): string {
  const a = comparable(place, was);
  const b = comparable(place, found);
  if (!a || !b) {
    return `  ${a ? "It existed and isn't put back" : "It didn't exist and isn't removed"}: ${short(a ?? b)}`;
  }
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((column) => !isDeepStrictEqual(a[column], b[column]))
    .map(
      (column) =>
        `  ${column}: was ${short(a[column])}, is given ${short(b[column])}`,
    )
    .join("\n");
}

function short(value: unknown): string {
  const text = JSON.stringify(value) ?? "nothing";
  return text.length > 300 ? `${text.slice(0, 300)}...` : text;
}
