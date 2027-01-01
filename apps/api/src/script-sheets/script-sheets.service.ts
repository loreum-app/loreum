import {
  BadRequestException,
  ConflictException,
  Injectable,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  NARRATOR,
  PLAYER,
  SCRIPT_SHEET_LIMITS,
  type ScriptSheetOptions,
  type ScriptSheetSaved,
  type ScriptSheetSummary,
  type TranslationReview,
  type TranslationReviewRow,
} from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import {
  AuditLedgerService,
  type LedgerWriter,
} from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import {
  lockWorld,
  type RecordSnapshot,
  type Tx,
} from "../audit/record-snapshot";
import { batchSizes } from "../prisma/batches";
import { PrismaService } from "../prisma/prisma.service";
import { assertWorldHasQuests } from "../quests/linked-records";
import { lockCalendar } from "../timeline/calendar-lock";
import { readsRightToLeft } from "./languages";
import { compareMarks } from "./marks";
import {
  changeOf,
  loadSources,
  loadSpeakers,
  readStoryTexts,
  type StoredText,
  type StorySource,
  type StoryText,
  type StoryTexts,
} from "./story-texts";
import {
  readTranslationSheet,
  type SheetTranslation,
} from "./translation-sheet";
import type { ReadFor } from "./read-xlsx";
import { MAX_CELL_LENGTH, writeXlsx, type SheetColumn } from "./xlsx";
import { safeFileName } from "../projects/export/file-names";

/** The most text one sheet holds, so that one request can't fill the memory. */
const MAX_SHEET_CHARACTERS = 30_000_000;

/** The most of the notes on a speaker that each of their rows repeats. */
const MAX_NOTES_LENGTH = 4_000;

const CHANGED_SINCE =
  "The story has changed since you opened this. Check it, then try again.";

/** A text's row as it is to be. */
type TextRow = Omit<Prisma.ScriptTextCreateManyInput, "trackId">;

/** Whom a speaker's key names, for a sheet. */
type NameOf = (speakerKey: string) => string;

/**
 * Voice scripts and translation sheets, and what was last recorded, sent to
 * translators, and translated. Only authors may read any of it.
 */
@Injectable()
export class ScriptSheetsService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  async summary(
    projectId: string,
    options: ScriptSheetOptions,
  ): Promise<ScriptSheetSummary> {
    return this.snapshot(async (tx) => {
      const sources = await loadSources(tx, projectId);
      const speakers = await loadSpeakers(tx, projectId);
      const tracks = await tx.scriptTrack.groupBy({
        by: ["language"],
        where: { projectId },
        orderBy: { language: "asc" },
      });
      const recording = options.language === undefined;
      const counts = {
        texts: 0,
        added: 0,
        changed: 0,
        removed: 0,
        translated: 0,
        outOfDate: 0,
      };
      const version = new SetVersion();
      for await (const part of readStoryTexts(tx, projectId, {
        ...options,
        sources,
      })) {
        version.add(part);
        counts.texts += part.texts.length;
        counts.removed += part.removed.length;
        for (const { stored, ...text } of part.texts) {
          const change = changeOf(text, stored, { recording });
          if (change === "New") counts.added += 1;
          else if (change) counts.changed += 1;
          if (stored?.translation == null) continue;
          if (stored.translatedFrom === text.text) counts.translated += 1;
          else counts.outOfDate += 1;
        }
      }
      const list = (source: StorySource["source"]) =>
        sources
          .filter((row) => row.source === source)
          .map(({ id, name }) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name));
      return {
        speakers: [...speakers.values()].map(({ id, name }) => ({
          key: id,
          name,
        })),
        quests: list("QUEST"),
        conversations: list("CONVERSATION"),
        languages: tracks.flatMap(({ language }) => language || []),
        hasRecorded: tracks.some(({ language }) => language === ""),
        counts,
        ...version.digest(),
      };
    });
  }

  /**
   * The .xlsx file of a voice script, or of a translation sheet, and the
   * versions of the set it was made from, for marking just that.
   */
  async sheet(
    projectId: string,
    options: ScriptSheetOptions & { changesOnly: boolean; secrets: boolean },
  ): Promise<{ file: Buffer; version: string; textsVersion: string }> {
    const { language, changesOnly, secrets } = options;
    const recording = language === undefined;
    return this.snapshot(async (tx) => {
      const sources = await loadSources(tx, projectId);
      const speakers = await loadSpeakers(tx, projectId);
      const nameOf: NameOf = (key) => {
        if (key === NARRATOR) return "Narrator";
        if (key === PLAYER) return "Player";
        const speaker = speakers.get(key);
        return speaker && (secrets || !speaker.secret) ? speaker.name : "";
      };
      const shared = { language: language ?? "", nameOf };
      const columns: Column[] = recording
        ? voiceColumns({
            ...shared,
            voiceNotesOf: (key) =>
              secrets ? shortened(speakers.get(key)?.voiceNotes ?? "") : "",
          })
        : translationColumns(shared);
      const parts = readStoryTexts(tx, projectId, {
        ...options,
        sources,
        nameOf: (key) => nameOf(key) || "Someone",
      });

      const version = new SetVersion();
      const rowsOf = async function* () {
        let count = 0;
        let characters = 0;
        for await (const part of parts) {
          version.add(part);
          for (const line of sheetLines(part, {
            recording,
            secrets,
            speakers,
          })) {
            if (changesOnly && !line.change) continue;
            const cells = columns.map((column) => column.value(line));
            count += 1;
            characters += cells.reduce((sum, cell) => sum + cell.length, 0);
            if (
              count > SCRIPT_SHEET_LIMITS.rows ||
              characters > MAX_SHEET_CHARACTERS
            ) {
              throw new BadRequestException(
                `That's more than ${SCRIPT_SHEET_LIMITS.rows.toLocaleString("en-US")} rows, the most one sheet can have. Choose a quest, a conversation, or a speaker.`,
              );
            }
            if (cells.some((cell) => cell.length > MAX_CELL_LENGTH)) {
              throw new BadRequestException(
                `A text of ${part.source.name} is longer than a spreadsheet cell can hold (${MAX_CELL_LENGTH.toLocaleString("en-US")} characters): "${(line.text ?? line.stored?.sentText ?? "").slice(0, 60)}…". Shorten it first.`,
              );
            }
            yield cells;
          }
        }
      };
      const file = await writeXlsx(
        recording ? "Voice script" : "Translation",
        columns,
        rowsOf(),
      );
      return { file, ...version.digest() };
    });
  }

  /**
   * Marks the texts the options cover as recorded, or as sent to translators.
   * Texts that are gone are forgotten, with their translations. A line that
   * someone else says now keeps its older text for their script.
   */
  async mark(
    projectId: string,
    { version, ...options }: ScriptSheetOptions & { version: string },
    audit?: AuditContext,
  ) {
    const recording = options.language === undefined;
    return this.write(
      projectId,
      options.language ?? "",
      audit,
      async (tx, ledger) => {
        const speakers = await loadSpeakers(tx, projectId);
        const nameOf: NameOf = (key) => speakers.get(key)?.name ?? "";
        const sentAt = new Date();
        const seen = new SetVersion();
        let saved = 0;
        const snapshots = new Map<string, RecordSnapshot | null>();
        const parts = readStoryTexts(tx, projectId, {
          ...options,
          sources: await loadSources(tx, projectId),
          beforeTracks: (ids) => lockTracks(ledger, projectId, ids, snapshots),
        });
        for await (const part of parts) {
          seen.add(part);
          const writes = [
            ...part.texts
              .filter(({ stored, ...text }) =>
                changeOf(text, stored, { recording }),
              )
              .map((text): TextRow => ({
                ...text.stored,
                ...sentAs(text, nameOf, sentAt),
              })),
            // With nobody as its speaker, the row is no longer listed for the
            // first one, and the line still counts as changed for the new one.
            ...part.removed
              .filter(({ isSaidByAnother }) => isSaidByAnother)
              .map(({ stored }): TextRow => ({ ...stored, speakerKey: "" })),
          ];
          const removed = part.removed
            .filter(({ isSaidByAnother }) => !isSaidByAnother)
            .map(({ stored }) => stored.textId);
          saved += writes.length + removed.length;
          await saveTrack(tx, ledger, {
            projectId,
            language: options.language ?? "",
            part,
            writes,
            removed,
            before: snapshots.get(part.trackId ?? "") ?? null,
          });
        }
        // Compared last, so that what was marked is exactly what was read.
        if (seen.digest().version !== version) {
          throw new ConflictException(CHANGED_SINCE);
        }
        return saved;
      },
    );
  }

  /** What saving an uploaded sheet would do. Changes nothing. */
  async review(
    projectId: string,
    file: Buffer,
    reader: ReadFor,
  ): Promise<TranslationReview> {
    const sheet = await readTranslationSheet(file, reader);
    return this.snapshot(async (tx) => {
      await assertRoomForLanguage(tx, projectId, sheet.language);
      const { review } = await this.compare(tx, projectId, sheet);
      return review;
    });
  }

  /** Saves the translations of an uploaded sheet, as its review showed them. */
  async saveTranslations(
    projectId: string,
    file: Buffer,
    options: { version: string; mismatched: boolean },
    reader: ReadFor,
    audit?: AuditContext,
  ) {
    const sheet = await readTranslationSheet(file, reader);
    const { language } = sheet;
    return this.write(projectId, language, audit, async (tx, ledger) => {
      const speakers = await loadSpeakers(tx, projectId);
      const nameOf: NameOf = (key) => speakers.get(key)?.name ?? "";
      const snapshots = new Map<string, RecordSnapshot | null>();
      const { review, found } = await this.compare(
        tx,
        projectId,
        sheet,
        (ids) => lockTracks(ledger, projectId, ids, snapshots),
      );
      if (review.version !== options.version) {
        throw new ConflictException(CHANGED_SINCE);
      }
      const now = new Date();
      let saved = 0;
      for (const { part, rows } of found) {
        const writes = rows
          .filter(({ mismatched }) => options.mismatched || !mismatched)
          .map(({ text, translation, original }): TextRow => ({
            // Texts nobody marked count as sent as they were translated.
            ...(text.stored ??
              sentAs({ ...text, text: original }, nameOf, now)),
            translation,
            translatedFrom: original,
            translatedAt: now,
          }));
        saved += writes.length;
        await saveTrack(tx, ledger, {
          projectId,
          language,
          part,
          writes,
          removed: [],
          before: snapshots.get(part.trackId ?? "") ?? null,
        });
      }
      return saved;
    });
  }

  /**
   * Forgets every mark and translation of a language, or with "" everything
   * marked as recorded.
   */
  async forget(projectId: string, language: string, audit?: AuditContext) {
    return this.write(projectId, language, audit, async (tx, ledger) => {
      const tracks = await tx.scriptTrack.findMany({
        where: { projectId, language },
        orderBy: { id: "asc" },
        select: { id: true },
      });
      const snapshots = new Map<string, RecordSnapshot | null>();
      await lockTracks(
        ledger,
        projectId,
        tracks.map(({ id }) => id),
        snapshots,
      );
      for (const { id } of tracks) {
        await deleteTrack(tx, ledger, projectId, id, snapshots.get(id) ?? null);
      }
      return tracks.length;
    });
  }

  /** The rows of a sheet beside the texts they are for. */
  private async compare(
    tx: Tx,
    projectId: string,
    sheet: { language: string; rows: SheetTranslation[]; empty: number },
    beforeTracks?: (ids: string[]) => Promise<void>,
  ) {
    const left = new Map(sheet.rows.map((row) => [row.id, row]));
    const list = () => ({ count: 0, rows: [] as TranslationReviewRow[] });
    const review: TranslationReview = {
      language: sheet.language,
      added: list(),
      changed: list(),
      outOfDate: list(),
      mismatched: list(),
      unknown: { count: 0, rows: [] },
      unchanged: 0,
      empty: sheet.empty,
      superseded: 0,
      version: "",
    };
    const version = createHash("sha256").update(JSON.stringify(sheet));
    const found: {
      part: StoryTexts;
      rows: (SheetTranslation & {
        text: StoryTexts["texts"][number];
        mismatched: boolean;
      })[];
    }[] = [];
    const parts = readStoryTexts(tx, projectId, {
      language: sheet.language,
      sources: await loadSources(tx, projectId),
      beforeTracks,
    });
    for await (const part of parts) {
      const rows: (typeof found)[number]["rows"] = [];
      for (const text of part.texts) {
        const row = left.get(text.id);
        if (!row) continue;
        left.delete(text.id);
        const { stored } = text;
        version.update(
          JSON.stringify([
            text.id,
            text.text,
            stored?.sentText,
            stored?.translation,
            stored?.translatedFrom,
          ]),
        );
        const isCurrent = sameText(row.original, text.text);
        // The current text exactly, whatever a spreadsheet did to its ends.
        const original = isCurrent ? text.text : row.original;
        const previous = stored?.translation ?? null;
        if (
          previous === row.translation &&
          stored?.translatedFrom === original
        ) {
          review.unchanged += 1;
          continue;
        }
        if (
          previous !== null &&
          !isCurrent &&
          stored?.translatedFrom === text.text
        ) {
          review.superseded += 1;
          continue;
        }
        const marks = compareMarks(original, row.translation);
        const mismatched = marks.missing.length + marks.extra.length > 0;
        rows.push({ ...row, original, text, mismatched });
        const to = mismatched
          ? review.mismatched
          : !isCurrent
            ? review.outOfDate
            : previous === null
              ? review.added
              : review.changed;
        to.count += 1;
        if (to.rows.length < SCRIPT_SHEET_LIMITS.listed) {
          to.rows.push({
            row: row.row,
            id: text.id,
            place: part.source.name,
            original,
            current: isCurrent ? null : text.text,
            translation: row.translation,
            previous,
            ...marks,
          });
        }
      }
      if (rows.length)
        found.push({ part: { ...part, texts: [], removed: [] }, rows });
    }
    review.unknown = {
      count: left.size,
      rows: [...left.values()]
        .slice(0, SCRIPT_SHEET_LIMITS.listed)
        .map(({ row, id }) => ({ row, id })),
    };
    for (const kind of [
      "added",
      "changed",
      "outOfDate",
      "mismatched",
    ] as const) {
      review[kind].rows.sort((a, b) => a.row - b.row);
    }
    review.version = version.digest("hex");
    return { review, found };
  }

  /** Reads from one state of the world. */
  private snapshot<T>(read: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(read, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 10_000,
      timeout: 60_000,
    });
  }

  /**
   * Runs a change as one operation of the history. Changes to one language
   * of a world wait for each other.
   */
  private async write(
    projectId: string,
    language: string,
    audit: AuditContext | undefined,
    work: (tx: Tx, ledger: LedgerWriter) => Promise<number>,
  ): Promise<ScriptSheetSaved & { historyEntryId: string | null }> {
    const run = () =>
      this.auditLedger.transact(audit, async (tx, ledger) => {
        await assertWorldHasQuests(tx, projectId);
        await lockCalendar(tx, projectId, "shared");
        const key = `script-sheets:${projectId}:${language}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
        if (language) await assertRoomForLanguage(tx, projectId, language);
        // The tracks are locked a few at a time, as they are read.
        const tracks = await tx.scriptTrack.count({
          where: { projectId, language },
        });
        if (tracks > batchSizes.lock) await lockWorld(tx, projectId);
        return work(tx, ledger);
      });
    try {
      if (!audit) return { saved: await run(), historyEntryId: null };
      const { result, historyEntryId } = await this.auditLedger.batch(
        projectId,
        audit,
        run,
        { lockRenames: false },
      );
      return { saved: result, historyEntryId };
    } catch (error) {
      // An undo put a track back between the read and the write.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2002" || error.code === "P2025")
      ) {
        throw new ConflictException(CHANGED_SINCE);
      }
      throw error;
    }
  }
}

/** Whether two texts read the same; spreadsheets may drop spaces at the ends. */
const sameText = (a: string, b: string) =>
  a.replace(/\r\n?/g, "\n").trim() === b.replace(/\r\n?/g, "\n").trim();

/** Names a set of texts, with what was marked of them and without. */
class SetVersion {
  private readonly texts = createHash("sha256");
  private readonly marks = createHash("sha256");

  add({ source, texts, removed }: StoryTexts) {
    const marked = (row: StoredText | null) =>
      row && [row.textId, row.sentText, row.speakerKey, row.direction];
    // Whether a source without texts is listed can depend on its marks.
    if (texts.length) {
      this.texts.update(
        JSON.stringify([
          source.id,
          texts.map(({ id, text, speakerKey, direction }) => [
            id,
            text,
            speakerKey,
            direction,
          ]),
        ]),
      );
    }
    this.marks.update(
      JSON.stringify([
        source.id,
        texts.map(({ stored }) => marked(stored)),
        removed.map(({ stored }) => marked(stored)),
      ]),
    );
  }

  /** Call once, after everything was added. */
  digest(): { version: string; textsVersion: string } {
    const textsVersion = this.texts.digest("hex");
    return {
      version: this.marks.update(textsVersion).digest("hex"),
      textsVersion,
    };
  }
}

const sentAs = (text: StoryText, nameOf: NameOf, sentAt: Date): TextRow => ({
  textId: text.id,
  speakerKey: text.speakerKey,
  speaker: nameOf(text.speakerKey),
  direction: text.direction,
  sentText: text.text,
  sentAt,
});

async function assertRoomForLanguage(
  tx: Tx,
  projectId: string,
  language: string,
) {
  const languages = await tx.scriptTrack.findMany({
    where: { projectId, language: { notIn: ["", language] } },
    distinct: ["language"],
    select: { language: true },
  });
  if (languages.length >= SCRIPT_SHEET_LIMITS.languages) {
    throw new BadRequestException(
      `A world can be translated into at most ${SCRIPT_SHEET_LIMITS.languages} languages.`,
    );
  }
}

async function lockTracks(
  ledger: LedgerWriter,
  projectId: string,
  ids: readonly string[],
  snapshots: Map<string, RecordSnapshot | null>,
) {
  const captured = await ledger.captureAll(
    projectId,
    ids.map((targetId) => ({ model: "ScriptTrack", targetId })),
  );
  for (const [index, id] of ids.entries()) snapshots.set(id, captured[index]!);
}

async function deleteTrack(
  tx: Tx,
  ledger: LedgerWriter,
  projectId: string,
  id: string,
  before: RecordSnapshot | null,
) {
  await tx.scriptTrack.delete({ where: { id, projectId } });
  await ledger.record({
    projectId,
    operation: "DELETE",
    model: "ScriptTrack",
    targetId: id,
    before,
  });
}

/** Writes and deletes rows of one track, and deletes one left without rows. */
async function saveTrack(
  tx: Tx,
  ledger: LedgerWriter,
  change: {
    projectId: string;
    language: string;
    part: Pick<StoryTexts, "source" | "trackId">;
    writes: readonly TextRow[];
    removed: readonly string[];
    before: RecordSnapshot | null;
  },
) {
  const { projectId, language, part, writes, removed, before } = change;
  if (writes.length + removed.length === 0) return;
  const { source, id: sourceId, name } = part.source;
  const isNew = part.trackId === null;
  const trackId =
    part.trackId ??
    (
      await tx.scriptTrack.create({
        data: { projectId, language, source, sourceId, name },
      })
    ).id;
  // Replaced rather than updated one by one: a set can have a thousand rows.
  await tx.scriptText.deleteMany({
    where: {
      trackId,
      textId: { in: [...removed, ...writes.map(({ textId }) => textId)] },
    },
  });
  await tx.scriptText.createMany({
    data: writes.map((row) => ({ ...row, trackId })),
  });
  if ((await tx.scriptText.count({ where: { trackId } })) === 0) {
    await deleteTrack(tx, ledger, projectId, trackId, before);
    return;
  }
  if (!isNew) {
    await tx.scriptTrack.update({
      where: { id: trackId, projectId },
      data: { name },
    });
  }
  await ledger.record({
    projectId,
    operation: isNew ? "CREATE" : "UPDATE",
    model: "ScriptTrack",
    targetId: trackId,
    before,
  });
}

// ── Sheets ────────────────────────────────────────────────────────────────

/** One row of a sheet: a text, or with only `stored`, one that is gone. */
interface SheetLine {
  id: string;
  change: string;
  source: StorySource;
  text: string | null;
  current: StoryText | null;
  stored: StoredText | null;
  speakerKey: string;
  /** For a text that is gone: the speaker's name when it was marked. */
  formerSpeaker: string;
}

interface Column extends SheetColumn {
  value: (line: SheetLine) => string;
}

function* sheetLines(
  part: StoryTexts,
  options: {
    recording: boolean;
    secrets: boolean;
    speakers: ReadonlyMap<string, { secret: boolean }>;
  },
): Generator<SheetLine> {
  const { recording, secrets } = options;
  for (const { stored, ...current } of part.texts) {
    yield {
      id: current.id,
      change: changeOf(current, stored, { recording }),
      source: part.source,
      text: current.text,
      current,
      stored,
      speakerKey: current.speakerKey,
      formerSpeaker: "",
    };
  }
  for (const { stored } of part.removed) {
    yield {
      id: stored.textId,
      change: "Removed",
      source: part.source,
      text: null,
      current: null,
      stored,
      speakerKey: stored.speakerKey,
      // Whether someone who says nothing now, or is deleted, is secret can't
      // be told.
      formerSpeaker: secrets ? stored.speaker : "",
    };
  }
}

const isChanged = ({ change }: SheetLine) =>
  change === "Removed" || change.startsWith("Changed");

function sharedColumns({ nameOf }: { nameOf: NameOf }) {
  return {
    id: { title: "Id", width: 28, value: (line) => line.id },
    change: { title: "Change", width: 12, value: (line) => line.change },
    quest: {
      title: "Quest",
      width: 20,
      value: ({ source }) => source.quests.join(", "),
    },
    conversation: {
      title: "Conversation",
      width: 20,
      value: ({ source }) =>
        source.source === "CONVERSATION" ? source.name : "",
    },
    speaker: {
      title: "Speaker",
      width: 18,
      value: (line) => nameOf(line.speakerKey) || line.formerSpeaker,
    },
    direction: {
      title: "Direction",
      width: 24,
      value: (line) => line.current?.direction ?? "",
    },
    conditions: {
      title: "Only if",
      width: 24,
      value: (line) => line.current?.conditions.join("\n") ?? "",
    },
    before: {
      title: "Before",
      width: 36,
      value: (line) => line.current?.before ?? "",
    },
    after: {
      title: "After",
      width: 36,
      value: (line) => line.current?.after ?? "",
    },
  } satisfies Record<string, Column>;
}

const shortened = (notes: string) =>
  notes.length > MAX_NOTES_LENGTH
    ? `${notes.slice(0, MAX_NOTES_LENGTH)}… (shortened, see the character's page)`
    : notes;

const olderText = (line: SheetLine) =>
  isChanged(line) && line.stored?.sentText !== line.text
    ? (line.stored?.sentText ?? "")
    : "";

function voiceColumns(options: {
  nameOf: NameOf;
  voiceNotesOf: (speakerKey: string) => string;
}): Column[] {
  const { nameOf, voiceNotesOf } = options;
  const shared = sharedColumns(options);
  return [
    shared.id,
    shared.change,
    shared.quest,
    shared.conversation,
    shared.speaker,
    { title: "Line", width: 60, value: (line) => line.text ?? "" },
    { title: "Older line", width: 40, value: olderText },
    shared.direction,
    {
      title: "Older direction",
      width: 24,
      value: (line) =>
        isChanged(line) && line.stored!.direction !== line.current?.direction
          ? line.stored!.direction
          : "",
    },
    {
      title: "How they speak",
      width: 30,
      value: (line) => (line.current ? voiceNotesOf(line.speakerKey) : ""),
    },
    shared.conditions,
    shared.before,
    shared.after,
    {
      title: "Audio file",
      width: 44,
      value: (line) => {
        if (!line.current) return "";
        const speaker = nameOf(line.speakerKey);
        return `${speaker ? `${safeFileName(speaker)}_` : ""}${line.id}.wav`;
      },
    },
  ];
}

function translationColumns(options: {
  nameOf: NameOf;
  language: string;
}): Column[] {
  const { language } = options;
  const rightToLeft = readsRightToLeft(language);
  const shared = sharedColumns(options);
  /** A translation of another original than the current one. */
  const older = ({ stored, text }: SheetLine) =>
    stored?.translation != null && stored.translatedFrom !== text
      ? stored
      : null;
  const isTranslated = ({ stored, text }: SheetLine) =>
    stored?.translation != null && stored.translatedFrom === text;
  return [
    shared.id,
    shared.change,
    shared.quest,
    shared.conversation,
    shared.speaker,
    { title: "Type", width: 14, value: (line) => line.current?.kind ?? "" },
    { title: "Original", width: 60, value: (line) => line.text ?? "" },
    {
      title: `Translation (${language})`,
      width: 60,
      rightToLeft,
      value: (line) => (isTranslated(line) ? line.stored!.translation! : ""),
    },
    {
      title: "Older original",
      width: 40,
      // Beside an older translation, the text it was made from.
      value: (line) => older(line)?.translatedFrom ?? olderText(line),
    },
    {
      title: "Older translation",
      width: 40,
      rightToLeft,
      value: (line) => older(line)?.translation ?? "",
    },
    shared.direction,
    shared.conditions,
    shared.before,
    shared.after,
  ];
}
