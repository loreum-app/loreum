import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { referenceKey } from "@loreum/references";
import { ChangedMeanwhile } from "../audit/expected-values";
import type { Tx } from "../audit/record-snapshot";
import { omit } from "../common/utils/omit";
import { targetsByKeys } from "../references/reference-index";
import { SECTION_FIELDS } from "../sections/section-text";
import { pickTexts, readerTexts } from "../sections/section-writes";
import type { EntityNameRow } from "../entities/entity-names";
import { loadStatusCalendar } from "../entities/entity-statuses";
import {
  dateMoment,
  dateText,
  shownWritten,
  startOf,
  statusCalendarOf,
  type StatusCalendar,
  type StoredDate,
} from "../timeline/era-calendar";
import { requestedBoundDate } from "../timeline/requested-date";
import { boundEventSelect, InvalidPeriod } from "../timeline/period-bounds";
import type { Visibility } from "./visibility";
import { readerUserId, type WorldViewer } from "./world-viewer";

/*
 * What a player may change: only the characters assigned to them, and on
 * those only the fields the spec's "Player edits" lists. Status changes,
 * relationships, timeline participation, the secret flag, the character's
 * type and kind, and deleting it stay with the authors. Checked before the
 * ledger transaction, so a refused edit writes nothing.
 */

/**
 * Why a player's undo is refused, whatever the reason: a refusal can name a
 * record changed since, which may be one they can't see.
 */
export const PLAYER_UNDO_REFUSED =
  "This change can't be undone now: something it changed has changed since.";

/** Entity update fields a player may send for their own character. */
export const PLAYER_ENTITY_FIELDS = new Set([
  "name",
  "summary",
  "description",
  "backstory",
  "secrets",
  "shownTexts",
  "expected",
  "names",
  "namesPatch",
  "character",
]);

/** Character fields a player may send: the custom fields and sheet values. */
export const PLAYER_CHARACTER_FIELDS = new Set(["customFields"]);

/** One other name as a player sends it (EntityNameDto's shape). */
interface NameInput {
  id?: string;
  name: string;
  secret?: boolean;
  start?: unknown;
  end?: unknown;
  knowledge?: unknown;
}

interface NamesPatchInput {
  add?: NameInput[];
  update?: (Partial<NameInput> & { id: string })[];
  remove?: string[];
}

/**
 * The entity id of the player's own character at this address, by the
 * address rule for reads (Visibility.resolveEntityAddress). Throws
 * NotFoundException when the reader can't see it and ForbiddenException when
 * it isn't theirs.
 */
export async function assertOwnCharacter(
  db: Tx,
  viewer: WorldViewer,
  slug: string,
): Promise<string> {
  const visibility = await viewer.visibility();
  const entities = await db.entity.findMany({
    where: { projectId: viewer.project.id, ...visibility.where.entityAt(slug) },
    select: { id: true, slug: true },
  });
  // Another entity's name at the story cutoff can have the same slug as a
  // current one, which wins as it does for reads.
  const entity = entities.find((e) => e.slug === slug) ?? entities[0];
  if (!entity) throw new NotFoundException("Entity not found");
  if (!visibility.ownCharacters.has(entity.id)) {
    throw new ForbiddenException(
      "Players can change only the characters assigned to them",
    );
  }
  return entity.id;
}

function refuse(fields: string[]): never {
  throw new ForbiddenException(
    `Players can't change ${fields.join(", ")}; ask a GM in a comment`,
  );
}

/**
 * A player's update of their own character, checked and with other names
 * rewritten as a patch: the player doesn't see every name (Visibility.shows),
 * so a full list from them must not remove the others. A
 * full `names` list becomes add, update, and remove of the names they see.
 */
export async function playerEntityUpdate<T extends Record<string, unknown>>(
  db: Tx,
  viewer: WorldViewer,
  slug: string,
  dto: T,
): Promise<T> {
  const entityId = await assertOwnCharacter(db, viewer, slug);
  const refused = Object.entries(dto)
    .filter(
      ([key, value]) => value !== undefined && !PLAYER_ENTITY_FIELDS.has(key),
    )
    .map(([key]) => key);
  const character = dto.character as Record<string, unknown> | undefined;
  if (character) {
    for (const [key, value] of Object.entries(character)) {
      if (value !== undefined && !PLAYER_CHARACTER_FIELDS.has(key)) {
        refused.push(`character.${key}`);
      }
    }
  }
  if (refused.length) refuse(refused);
  // First, so that a text changed since the player opened it is refused for
  // that alone. Checked again under the record's lock when it is saved.
  await assertTextsAsShown(db, entityId, dto, await viewer.visibility());
  await assertOwnImageMentions(db, viewer, entityId, dto);
  await assertNamesFree(db, viewer.project.id, entityId, dto);
  if (dto.names === undefined && dto.namesPatch === undefined) return dto;

  const visibility = await viewer.visibility();
  const stored = await db.entityName.findMany({
    where: { entityId },
    select: { id: true, secret: true, endEventId: true },
  });
  // The player reads these names as still running, since the story cutoff
  // hides when they end. Sent back like that, they keep the stored end.
  const readsAsOpen = visibility.hidden?.openNames;
  const endOf = (id: string, end: unknown) =>
    end !== undefined && isOpenBound(end) && readsAsOpen?.has(id)
      ? undefined
      : end;
  const calendar = statusCalendarOf(viewer.project);
  const assertPeriodShown = (name: { start?: unknown; end?: unknown }) => {
    assertBoundShown(name.start, visibility, calendar);
    assertBoundShown(name.end, visibility, calendar);
  };
  const sent = dto.namesPatch as NamesPatchInput | undefined;
  const endAsSeen = await endsAsSeen(
    db,
    viewer.project.id,
    visibility,
    calendar,
    [
      ...((dto.names as NameInput[] | undefined) ?? []),
      ...(sent?.add ?? []),
      ...(sent?.update ?? []),
    ].map((name) => name.end),
  );
  // A name sent back with the event it already ends at keeps the link,
  // unless the cutoff hides that end: the player doesn't read it, and an
  // answer that depended on it would tell them where the name ends.
  const linkedEnd = new Map(
    stored
      .filter((row) => !readsAsOpen?.has(row.id))
      .map((row) => [row.id, row.endEventId]),
  );
  const withEndAsSeen = <N extends { id?: string; end?: unknown }>(
    name: N,
  ): N => {
    const { end } = name;
    if (end === undefined || end === null || typeof end !== "object") {
      return name;
    }
    const eventId = (end as BoundInput).eventId;
    const unchanged =
      typeof eventId === "string" &&
      name.id !== undefined &&
      linkedEnd.get(name.id) === eventId;
    return unchanged ? name : { ...name, end: endAsSeen(end) };
  };
  const seen = new Set(
    stored.filter((row) => visibility.shows(row)).map((row) => row.id),
  );
  const assertSeen = (id: string) => {
    if (!seen.has(id)) throw new NotFoundException(`Name ${id} not found`);
  };
  const assertNoAuthorFields = (name: {
    secret?: boolean;
    knowledge?: unknown;
  }) => {
    if (name.secret) refuse(["whether a name is secret"]);
    if (name.knowledge !== undefined) refuse(["who knows a name"]);
  };

  if (dto.namesPatch !== undefined) {
    const given = dto.namesPatch as NamesPatchInput;
    const patch: NamesPatchInput = {
      ...given,
      add: given.add?.map(withEndAsSeen),
      update: given.update?.map(withEndAsSeen),
    };
    for (const name of patch.add ?? []) {
      assertNoAuthorFields(name);
      assertPeriodShown(name);
    }
    for (const change of patch.update ?? []) {
      assertSeen(change.id);
      assertNoAuthorFields(change);
      assertPeriodShown(change);
    }
    for (const id of patch.remove ?? []) assertSeen(id);
    const update = patch.update?.map((change) => ({
      ...change,
      end: endOf(change.id, change.end),
    }));
    dto = { ...dto, namesPatch: { ...patch, update } };
  }
  if (dto.names === undefined) return dto;

  const names = (dto.names as NameInput[]).map(withEndAsSeen);
  for (const name of names) {
    assertNoAuthorFields(name);
    if (name.id !== undefined) assertSeen(name.id);
    assertPeriodShown(name);
  }
  const kept = new Set(names.flatMap((name) => (name.id ? [name.id] : [])));
  const patch: NamesPatchInput = {
    add: names.filter((name) => name.id === undefined),
    // In a full list a missing bound means an open period, while a patch
    // keeps a missing field as stored; spell the bounds out.
    update: names.flatMap(({ id, ...change }) =>
      id === undefined
        ? []
        : [
            {
              id,
              ...change,
              start: change.start ?? null,
              end: endOf(id, change.end ?? null),
            },
          ],
    ),
    remove: [...seen].filter((id) => !kept.has(id)),
  };
  return { ...omit(dto, "names"), namesPatch: patch } as unknown as T;
}

/** One end of a period as a player sends it (EntityNameBoundInput's shape). */
interface BoundInput {
  eventId?: unknown;
  date?: unknown;
  dateValue?: unknown;
  dateWritten?: unknown;
}

/** Whether a bound a request sent leaves that end of the period open. */
function isOpenBound(bound: unknown): boolean {
  if (bound === null || typeof bound !== "object") return bound === null;
  const { eventId, date, dateValue, dateWritten } = bound as BoundInput;
  const isEmpty = (text: unknown) =>
    typeof text !== "string" || text.trim() === "";
  return (
    eventId == null &&
    dateValue == null &&
    isEmpty(date) &&
    isEmpty(dateWritten)
  );
}

/** The date a bound a request sent stands for, or null when it has no place. */
function dateOfBound(
  bound: BoundInput,
  calendar: StatusCalendar,
): StoredDate | null {
  const { date, dateValue, dateWritten } = bound;
  try {
    return requestedBoundDate(
      {
        date: typeof date === "string" ? date : null,
        dateValue: typeof dateValue === "number" ? dateValue : null,
        dateWritten: typeof dateWritten === "string" ? dateWritten : null,
      },
      null,
      calendar,
      "The date",
    );
  } catch (error) {
    if (error instanceof BadRequestException) return null;
    throw error;
  }
}

/**
 * Throws unless a player may set this end of a name's period: at an event
 * they see, or on a date up to the story cutoff. A name they see starts by
 * the cutoff, and an end the cutoff hides from them is after it, so no date
 * they may set is checked against a hidden end, and whether a save is
 * accepted never depends on one. An event they don't see is refused as the
 * write refuses one that doesn't exist (see playerNameRefusal). A date the
 * calendar can't place is left for the write to refuse.
 */
function assertBoundShown(
  bound: unknown,
  visibility: Visibility,
  calendar: StatusCalendar,
): void {
  const cutoff = visibility.hidden;
  if (!cutoff || bound === null || typeof bound !== "object") return;
  const { eventId } = bound as BoundInput;
  if (typeof eventId === "string") {
    if (visibility.hides(eventId)) throw new PlayerPeriodRefused();
    return;
  }
  const date = dateOfBound(bound as BoundInput, calendar);
  if (date && cutoff.hidesDate(date)) {
    throw new BadRequestException(
      "A name's period can't start or end after the date this world's story is shown up to. Choose an earlier date.",
    );
  }
}

/**
 * How a player's end for a name is saved when it names an event, in a world
 * with a story cutoff: as the player reads the event. An event that runs
 * past the cutoff reads to them like one without an end, so an end at either
 * is saved as the date the event starts. Linked to the event, the name would
 * end where the event does, and whether its period is in order, and whether
 * it then reads as still running, would tell the two apart. An end at an
 * event whose end they see stays linked to it. Other ends, and an event the
 * calendar can't place, are returned as they are for the write to check.
 */
async function endsAsSeen(
  db: Tx,
  projectId: string,
  visibility: Visibility,
  calendar: StatusCalendar,
  ends: readonly unknown[],
): Promise<(end: unknown) => unknown> {
  const cutoff = visibility.hidden;
  const eventIdOf = (end: unknown) => {
    const eventId =
      end !== null && typeof end === "object"
        ? (end as BoundInput).eventId
        : undefined;
    return typeof eventId === "string" && !visibility.hides(eventId)
      ? eventId
      : undefined;
  };
  const ids = [...new Set(ends.flatMap((end) => eventIdOf(end) ?? []))];
  if (!cutoff || !Number.isFinite(cutoff.at) || !ids.length) {
    return (end) => end;
  }
  const events = await db.timelineEvent.findMany({
    where: { projectId, id: { in: ids } },
    select: boundEventSelect,
  });
  const startDates = new Map<string, BoundInput>();
  for (const event of events) {
    const hasEnd =
      calendar.mode === "custom"
        ? event.endDateValue !== null
        : !!event.endDate;
    const isEndless = !hasEnd || cutoff.openEvents.has(event.id);
    const start = startOf(event);
    if (!isEndless || !dateMoment(start, calendar)) continue;
    const dateWritten = shownWritten(start, calendar);
    startDates.set(
      event.id,
      dateWritten !== null
        ? { dateWritten }
        : calendar.mode === "custom"
          ? { dateValue: start.dateValue }
          : { date: start.date },
    );
  }
  return (end) => startDates.get(eventIdOf(end) ?? "") ?? end;
}

/**
 * Writes the world's Authors/GMs a note when a player's save took away ends
 * of names that the story cutoff hides from the player: an end they set on a
 * name that reads to them as still running, or such a name removed or sent
 * again as a new one. The save is accepted like any other, so its answer
 * tells the player nothing, and the note keeps each lost end for the authors
 * to put back. Called in the save's transaction, after the names are
 * written, so the note is saved with the change or not at all.
 */
export async function noteHiddenEndsLost(
  tx: Tx,
  writer: Visibility,
  change: {
    projectId: string;
    character: { id: string; name: string };
    /** The character's names before the save. */
    before: readonly EntityNameRow[];
    playerUserId: string | null;
  },
): Promise<void> {
  if (writer.audience !== "player") return;
  const open = writer.hidden?.openNames;
  const held = change.before.filter((row) => open?.has(row.id));
  if (!held.length) return;
  const after = new Map(
    (
      await tx.entityName.findMany({
        where: { entityId: change.character.id },
        select: {
          id: true,
          endEventId: true,
          endDate: true,
          endDateValue: true,
          endDateWritten: true,
        },
      })
    ).map((row) => [row.id, row]),
  );
  const calendar = await loadStatusCalendar(tx, change.projectId);
  const lost = held.flatMap((row) => {
    const now = after.get(row.id);
    const kept =
      now &&
      now.endEventId === row.endEventId &&
      now.endDate === row.endDate &&
      now.endDateValue === row.endDateValue &&
      now.endDateWritten === row.endDateWritten;
    if (kept) return [];
    const ended = row.endEvent
      ? `at the event “${row.endEvent.name}”`
      : dateText(
          {
            date: row.endDate,
            dateValue: row.endDateValue,
            dateWritten: row.endDateWritten,
          },
          calendar,
        );
    const how = !now
      ? "name removed"
      : now.endEventId === null &&
          now.endDate === null &&
          now.endDateValue === null
        ? "end removed"
        : "end replaced";
    return [`“${row.name}” ended ${ended} (${how})`];
  });
  if (!lost.length) return;
  const player = change.playerUserId
    ? await tx.user.findUnique({
        where: { id: change.playerUserId },
        select: { name: true, username: true },
      })
    : null;
  const who = player?.name || player?.username || "A player";
  await tx.memberNote.create({
    data: {
      projectId: change.projectId,
      authorUserId: null,
      audience: "GM",
      title: "Name end lost",
      body:
        `${who} saved the other names of ${change.character.name}, and the save took away these ends after the story cutoff, which players can't see: ${lost.join("; ")}. ` +
        "Set each again if it should stand.",
    },
  });
}

/** The texts of a character that `shownTexts` may name. */
const SHOWN_TEXT_FIELDS = [
  "summary",
  "description",
  "backstory",
  "secrets",
] as const;

/** A player's save of a text that changed since they opened it. */
export class TextChangedSinceShown extends ConflictException {
  constructor() {
    super(
      "This text changed since you opened it. Copy your changes, then reload the page.",
    );
  }
}

/**
 * Throws TextChangedSinceShown unless the player would still read each text
 * they send as `shownTexts` says they were shown it. A text they were shown
 * can hold a section that was taken back from them since, and saving it would
 * make the section's words part of the open text. The refusal is the same
 * whatever changed, so it doesn't tell that there was a section. Without
 * `shownTexts` nothing is checked: clients older than 0.15.0 send none.
 */
export async function assertTextsAsShown(
  db: Tx,
  entityId: string,
  dto: { shownTexts?: unknown },
  writer: Visibility,
): Promise<void> {
  if (dto.shownTexts === undefined || dto.shownTexts === null) return;
  const sent = dto as Record<string, unknown>;
  const fields: readonly string[] = SHOWN_TEXT_FIELDS;
  for (const [field, text] of Object.entries(dto.shownTexts)) {
    if (!fields.includes(field)) {
      throw new BadRequestException(
        `shownTexts can't have the field "${field}". Use ${fields.join(", ")}.`,
      );
    }
    if (typeof text !== "string") {
      throw new BadRequestException(
        `The ${field} in shownTexts must be the text you were shown, or "" for an empty one.`,
      );
    }
  }
  const shownTexts = dto.shownTexts as Record<string, string>;
  const checked = SHOWN_TEXT_FIELDS.filter(
    (field) => shownTexts[field] !== undefined && sent[field] !== undefined,
  );
  if (!checked.length) return;
  const stored = await db.entity.findUniqueOrThrow({
    where: { id: entityId },
    select: {
      summary: true,
      description: true,
      backstory: true,
      secrets: true,
    },
  });
  const sections = await writer.sectionsIn(Object.values(stored), db);
  for (const field of checked) {
    const text = stored[field];
    const reads = text && writer.readText(entityId, field, text, sections);
    if ((reads ?? "") !== shownTexts[field]) throw new TextChangedSinceShown();
  }
}

/**
 * Throws unless a player may change this entity's gallery: it must be one
 * of their own characters.
 */
export async function assertPlayerGalleryEdit(
  db: Tx,
  viewer: WorldViewer,
  slug: string,
): Promise<void> {
  if (viewer.role !== "PLAYER") return;
  await assertOwnCharacter(db, viewer, slug);
}

/**
 * The keys of an entity's history snapshot a player's own edits change:
 * the update fields they may send (other names in either form, and a
 * character's custom fields), the slug that follows the name, and the
 * gallery. Derived from the write check's fields, so the two agree.
 */
export const PLAYER_SNAPSHOT_KEYS: ReadonlySet<string> = new Set([
  ...[...PLAYER_ENTITY_FIELDS].flatMap((field) =>
    field === "namesPatch"
      ? ["names"]
      : ["character", "shownTexts", "expected"].includes(field)
        ? []
        : [field],
  ),
  ...PLAYER_CHARACTER_FIELDS,
  "slug",
  "images",
  "imageUrl",
]);

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function secretNames(snapshot: Record<string, unknown>): unknown[] {
  const names = Array.isArray(snapshot.names) ? snapshot.names : [];
  return names.filter(
    (name) =>
      typeof name === "object" &&
      name !== null &&
      (name as { secret?: unknown }).secret === true,
  );
}

/**
 * Whether undoing an entity update would only change what a player may
 * change: every key that differs between the snapshots is one a player
 * edits, and the secret other names, which they can't see, are the same on
 * both sides. Undo applies the before snapshot, so this is exactly the
 * change an undo makes, whoever made the entry.
 */
export function isPlayerEditableChange(
  before: unknown,
  after: unknown,
): boolean {
  if (
    typeof before !== "object" ||
    before === null ||
    typeof after !== "object" ||
    after === null
  ) {
    return false;
  }
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const changed = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (key) => !same(b[key], a[key]),
  );
  return (
    changed.every((key) => PLAYER_SNAPSHOT_KEYS.has(key)) &&
    same(secretNames(b), secretNames(a))
  );
}

/**
 * Throws unless every picture a player's change mentions is one they
 * uploaded or one the character's text already mentioned. A reader may
 * open an image that visible text mentions (see imageVisibleTo), so writing
 * `image:<id>` of a picture only a secret record uses into their
 * character's text would show it to them and to everyone who reads the
 * character. The check covers every field a player may send, in REST and
 * MCP alike, since both go through playerEntityUpdate.
 *
 * A mention is found the way imageVisibleTo finds it: the id anywhere in
 * the text, whatever surrounds it. Both use Postgres substring matching, so
 * text this check lets through can't count as a mention there.
 */
async function assertOwnImageMentions(
  db: Tx,
  viewer: WorldViewer,
  entityId: string,
  dto: Record<string, unknown>,
): Promise<void> {
  const entity = await db.entity.findUniqueOrThrow({
    where: { id: entityId },
    include: { names: true, character: true },
  });
  // The text as it will be stored: a secret section the player can read is
  // a marker in it, so the section's pictures aren't ones they add, and
  // copying one of them into the open text is.
  const visibility = await viewer.visibility();
  const held = pickTexts(entity, SECTION_FIELDS.Entity);
  const texts = readerTexts(
    pickTexts(dto, SECTION_FIELDS.Entity),
    held,
    entityId,
    await visibility.sectionsIn(Object.values(held), db),
  );
  // What they were shown isn't written.
  const written = JSON.stringify({
    ...dto,
    shownTexts: undefined,
    expected: undefined,
    ...texts,
  });
  // Without the notes, which the player doesn't read: a picture only they
  // mention is not one the player was shown.
  const stored = JSON.stringify({ ...entity, notes: null });
  // Pictures in the world that someone else uploaded, named in the change
  // and not already in the character's text.
  const added = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM images
    WHERE "projectId" = ${viewer.project.id}
      AND "uploadedById" IS DISTINCT FROM ${readerUserId(viewer)}
      AND strpos(${written}, id) > 0
      AND strpos(${stored}, id) = 0
    LIMIT 1`;
  if (added.length) {
    throw new ForbiddenException(
      "Players can show only pictures they uploaded; upload the picture first",
    );
  }
}

/**
 * The answer a player's start or end for a name gets when it can't be used:
 * the same for an event they may not see, one that was deleted, one that
 * never existed, and a period out of order.
 */
export const PLAYER_PERIOD_REFUSED =
  "That start or end can't be used for the name's period. Choose another date or event.";

/** A player's period for a name that was refused. */
export class PlayerPeriodRefused extends BadRequestException {
  constructor() {
    super(PLAYER_PERIOD_REFUSED);
  }
}

/** The one answer a player's name gets when it can't be used, whatever the reason. */
export const PLAYER_NAME_REFUSED = "Choose a different name.";

/** A player's name for their character that was refused (see PlayerRenames). */
export class PlayerNameRefused extends BadRequestException {
  constructor() {
    super(PLAYER_NAME_REFUSED);
  }
}

/** Whether a change gives the character a name, main or other. */
export function namesTheCharacter(changes: Record<string, unknown>): boolean {
  return (
    changes.name !== undefined ||
    changes.names !== undefined ||
    changes.namesPatch !== undefined
  );
}

/** The names a change gives the character, main and other. */
export function namesGiven(changes: Record<string, unknown>): string[] {
  const patch = changes.namesPatch as NamesPatchInput | undefined;
  return [
    ...(typeof changes.name === "string" ? [changes.name] : []),
    ...((changes.names as NameInput[] | undefined) ?? []).map((n) => n.name),
    ...(patch?.add ?? []).map((n) => n.name),
    ...(patch?.update ?? []).flatMap((n) => (n.name ? [n.name] : [])),
  ].filter((name) => typeof name === "string" && name.trim() !== "");
}

/**
 * Throws PlayerNameRefused unless every name a player gives their character
 * is one no other record's [[link]] resolves by: the targets a plain link
 * with that name reaches (targetsByKeys, the resolver links use: entities'
 * names and other names, lore titles, and event names, secret ones
 * included) must be this character alone. Renaming rewrites the links to
 * the character, and a shared name would send an author's link to another
 * record, a hidden one included. A refusal does tell the player that some
 * record has the name; PlayerRenames bounds how often they can ask.
 */
async function assertNamesFree(
  db: Tx,
  projectId: string,
  entityId: string,
  dto: Record<string, unknown>,
): Promise<void> {
  const keys = [...new Set(namesGiven(dto).map((name) => referenceKey(name)))];
  if (!keys.length) return;
  const targets = await targetsByKeys(db, projectId, keys, {
    includeSecretNames: true,
    includeQuests: true,
  });
  const taken = [...targets.values()].some((list) =>
    list.some((target) => target.model !== "Entity" || target.id !== entityId),
  );
  if (taken) throw new PlayerNameRefused();
}

/**
 * For a player's change that names their character: turns any refusal the
 * write gives into PLAYER_NAME_REFUSED, so no refusal says more about the
 * world's other names than the shared-name check does. Other refusals pass,
 * and so do TextChangedSinceShown and ChangedMeanwhile, which say nothing
 * about names the player can't read.
 */
export function playerNameRefusal(changes: Record<string, unknown>) {
  const names = namesTheCharacter(changes);
  return (error: unknown): never => {
    if (names && error instanceof InvalidPeriod) {
      throw new PlayerPeriodRefused();
    }
    if (
      names &&
      !(error instanceof TextChangedSinceShown) &&
      !(error instanceof ChangedMeanwhile) &&
      (error instanceof BadRequestException ||
        error instanceof ConflictException)
    ) {
      throw new PlayerNameRefused();
    }
    throw error;
  };
}
