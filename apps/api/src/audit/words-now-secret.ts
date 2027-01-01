import { setImmediate } from "node:timers/promises";
import { referenceKey } from "@loreum/references";
import { inBatches } from "../prisma/batches";
import { withoutMarkers } from "../sections/section-text";
import { sentencesOf } from "./exposed-passages";
import type { Table, Tx } from "./record-snapshot";
import type { Row } from "./world-rows";

/*
 * Finds words that a restore would put in the open and that are somewhere
 * readers can't open now: in a secret section, a secret record, other name or
 * status change, or a text for authors only. The author may have moved them
 * there since. Search entries say for all text of a world whether it is one
 * of these (search_parts in the migration of the search index).
 *
 * A sentence of three words or more counts when a secret text of the world
 * has all its words in a row, or for a long one six of them. A shorter one
 * is too common for that: it counts when a secret text of the same record has
 * it as a whole sentence. A name counts when it is the name of a secret.
 *
 * A text belongs in one of these lists by what the reading routes answer to
 * players and to readers of the public wiki, whatever the page shows.
 */

/** The texts that readers can open, by table, unless the record is secret. */
export const OPEN_TEXTS: Partial<Record<Table, readonly string[]>> = {
  project: ["name", "description"],
  entity: ["kind", "summary", "description", "backstory"],
  entityStatus: ["status"],
  entityImage: ["label", "caption"],
  character: [
    "species",
    "role",
    "status",
    "age",
    "gender",
    "pronouns",
    "customFields",
  ],
  location: ["region", "condition", "customFields"],
  organization: ["ideology", "territory", "status", "customFields"],
  item: ["fields"],
  itemType: ["name", "description", "fieldSchema"],
  entityFieldSchema: ["fieldSchema", "kinds"],
  tag: ["name"],
  loreCategory: ["name"],
  loreArticle: ["content", "infobox"],
  timelineEvent: ["description"],
  timelineEventEntity: ["role"],
  era: ["description"],
  relationship: ["label", "targetLabel", "description", "metadata"],
  work: ["title", "synopsis"],
  chapter: ["title"],
  scene: ["title", "description", "content"],
  sceneCharacter: ["role"],
  plotline: ["name", "description", "thematicStatement"],
  plotPoint: ["title", "label", "description"],
  map: ["name"],
  mapLayer: ["name"],
  mapRegion: ["name"],
  mapRoute: ["name"],
  quest: ["summary", "reward"],
  treeLevel: ["name"],
};

/** A world's words for its dates, which it keeps or restores together. */
export const CALENDAR_WORDS = [
  "timelineCalendar",
  "timelineLabelPrefix",
  "timelineLabelSuffix",
  "timelineBeforeZeroPrefix",
  "timelineBeforeZeroSuffix",
] as const;

/** The names of things that can be secret, and of what can be named after one. */
export const OPEN_NAMES: Partial<Record<Table, string>> = {
  entity: "name",
  entityName: "name",
  loreArticle: "title",
  timelineEvent: "name",
  era: "name",
  quest: "name",
  treeLevel: "name",
  project: "name",
  itemType: "name",
  tag: "name",
  loreCategory: "name",
  work: "title",
  chapter: "title",
  scene: "title",
  plotline: "name",
  plotPoint: "title",
  map: "name",
  mapLayer: "name",
  mapRegion: "name",
  mapRoute: "name",
};

/** Texts with words as short as names, which count like names as well. */
export const OPEN_LABELS: Partial<Record<Table, readonly string[]>> = {
  entity: ["kind"],
  itemType: ["fieldSchema"],
  entityFieldSchema: ["fieldSchema", "kinds"],
};

/** The texts that only authors read. */
export const AUTHORS_TEXTS: Partial<Record<Table, readonly string[]>> = {
  entity: ["notes", "secrets"],
  character: ["voiceNotes"],
  chapter: ["notes"],
  scene: ["styleNotes"],
  plotPoint: ["guidance"],
  plotStructure: ["description", "beats"],
  quest: ["notes", "recommendedLevel"],
  questNode: ["title", "description"],
  questPath: ["label"],
  conversation: ["notes"],
  conversationLine: ["text", "direction"],
  styleGuide: [
    "pov",
    "tense",
    "voice",
    "tone",
    "pacing",
    "dialogueRules",
    "proseStyle",
    "vocabulary",
    "customRules",
  ],
};

/** What readers can open of some rows of a record. */
export interface OpenWords {
  texts: string[];
  names: string[];
}

export interface RecordWords {
  /** Names the record in the result. */
  key: string;
  recordId: string;
  now: OpenWords;
  then: OpenWords;
}

/** A secret text of the world, or the name of a secret. */
export interface SecretText {
  recordId: string;
  isName: boolean;
  text: string;
}

const MIN_WORDS = 3;
const RUN_WORDS = 6;
/** How much text is compared before other requests get a turn. */
const TURN_CHARACTERS = 50_000;

/** The strings of these columns, those inside stored JSON included. */
export function stringsOf(row: Row, columns: readonly string[]): string[] {
  const found: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string") {
      if (value.trim()) found.push(value);
    } else if (value && typeof value === "object") {
      Object.values(value).forEach(add);
    }
  };
  for (const column of columns) add(row[column]);
  return found;
}

/** The search index, where the secret texts are read, isn't complete yet. */
export class SecretsNotIndexed extends Error {}

/**
 * The words of each record that are secret now and that only the restored
 * record shows, by its key. `removed` holds secret texts that were deleted
 * since the moment. Throws SecretsNotIndexed while the search index is being
 * filled, because a secret that it lacks would go unnoticed.
 */
export async function wordsNowSecret(
  tx: Tx,
  projectId: string,
  records: () => Iterable<RecordWords>,
  removed: () => Iterable<SecretText>,
): Promise<Map<string, string[]>> {
  const turn = turns();
  const wanted = new MarkFilter();
  let isAnyNew = false;
  for (const record of records()) {
    for (const { marks } of changedWords(record)) {
      isAnyNew = true;
      marks.forEach((mark) => wanted.add(mark));
    }
    await turn(sizeOf(record.then) + sizeOf(record.now));
  }
  const passages = new Map<string, string[]>();
  if (!isAnyNew) return passages;
  if (await tx.searchFill.findFirst({ where: { finishedAt: null } })) {
    throw new SecretsNotIndexed("The search index isn't complete");
  }

  const secret = new Set<number>();
  const look = async (some: Iterable<SecretText>) => {
    for (const each of some) {
      for (const mark of secretMarks(each)) {
        if (wanted.mayHave(mark)) secret.add(mark);
      }
      await turn(each.text.length);
    }
  };
  await look(removed());
  for await (const some of secretTexts(tx, projectId)) await look(some);
  if (!secret.size) return passages;

  for (const record of records()) {
    const shown = changedWords(record).filter(({ marks }) =>
      marks.some((mark) => secret.has(mark)),
    );
    if (shown.length) {
      const open = new Set(
        record.now.texts
          .flatMap((text) => textMarks(record.recordId, text))
          .filter((mark) => secret.has(mark)),
      );
      const words = shown.flatMap(({ words, marks }) =>
        marks.some((mark) => secret.has(mark) && !open.has(mark))
          ? [words]
          : [],
      );
      if (words.length) passages.set(record.key, [...new Set(words)]);
    }
    await turn(sizeOf(record.then) + sizeOf(record.now));
  }
  return passages;
}

/**
 * Which marks were added, in 8 MB however many they are. It can take a mark
 * for one that was added, and never misses one.
 */
class MarkFilter {
  private static readonly BITS = 2 ** 26;
  private readonly words = new Uint32Array(MarkFilter.BITS / 32);

  add(mark: number): void {
    const bit = mark % MarkFilter.BITS;
    this.words[bit >>> 5]! |= 1 << (bit & 31);
  }

  mayHave(mark: number): boolean {
    const bit = mark % MarkFilter.BITS;
    return (this.words[bit >>> 5]! & (1 << (bit & 31))) !== 0;
  }
}

function sizeOf({ texts }: OpenWords): number {
  return texts.reduce((sum, text) => sum + text.length, 0);
}

function turns(): (characters: number) => Promise<void> {
  let compared = 0;
  return async (characters) => {
    compared += characters;
    if (compared < TURN_CHARACTERS) return;
    compared = 0;
    await setImmediate();
  };
}

/**
 * The sentences and names of the restored record that aren't in it now word
 * for word. Some of their words can still be; see textMarks.
 */
function changedWords({
  recordId,
  now,
  then,
}: RecordWords): { words: string; marks: number[] }[] {
  const texts = then.texts.filter((text) => !now.texts.includes(text));
  const names = then.names.filter((name) => !now.names.includes(name));
  const spokenIn = (text: string) => sentencesOf(withoutMarkers(text));
  const kept = new Set(texts.length ? now.texts.flatMap(spokenIn) : []);
  return [
    ...texts
      .flatMap(spokenIn)
      .filter((sentence) => !kept.has(sentence))
      .map((sentence) => {
        const spoken = wordMarks(sentence);
        const marks =
          spoken.length < MIN_WORDS
            ? shortMarks(recordId, spoken)
            : runsOf(spoken, Math.min(spoken.length, RUN_WORDS));
        return { words: sentence, marks };
      }),
    ...names.map((name) => ({ words: name, marks: [nameMark(name)] })),
  ];
}

function secretMarks({ recordId, isName, text }: SecretText): number[] {
  return isName ? [nameMark(text)] : textMarks(recordId, text);
}

/** Everything in a text that a sentence can be recognized by. */
function textMarks(recordId: string, text: string): number[] {
  const shown = withoutMarkers(text);
  const spoken = wordMarks(shown);
  const marks: number[] = [];
  for (let length = MIN_WORDS; length <= RUN_WORDS; length += 1) {
    for (const run of runsOf(spoken, length)) marks.push(run);
  }
  for (const sentence of sentencesOf(shown)) {
    // Longer than any two words are.
    if (sentence.length > 100) continue;
    const few = wordMarks(sentence);
    if (few.length < MIN_WORDS) marks.push(...shortMarks(recordId, few));
  }
  return marks;
}

// ── Words as numbers ──
// A large world has millions of runs of words.

const UNSPACED =
  /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{3ffff}]/u;
const WORD = /[\p{L}\p{N}\p{M}]+(?:'[\p{L}\p{N}\p{M}]+)*/gu;
const segmenter = new Intl.Segmenter("en", { granularity: "word" });

/** A number for each word, whatever its case, formatting, and punctuation. */
function wordMarks(text: string): number[] {
  const shown = text
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/’/g, "'")
    .normalize("NFKC")
    .toLowerCase();
  const marks: number[] = [];
  for (const [word] of shown.matchAll(WORD)) {
    if (!UNSPACED.test(word)) {
      marks.push(markOf(word));
      continue;
    }
    for (const { segment, isWordLike } of segmenter.segment(word)) {
      if (isWordLike) marks.push(markOf(segment));
    }
  }
  return marks;
}

function markOf(word: string): number {
  return combined(word.length, (add) => {
    for (let at = 0; at < word.length; at += 1) add(word.charCodeAt(at));
  });
}

function runsOf(words: readonly number[], length: number): number[] {
  const runs: number[] = [];
  for (let from = 0; from + length <= words.length; from += 1) {
    runs.push(
      combined(length, (add) => {
        for (let at = from; at < from + length; at += 1) {
          add(words[at]! | 0);
          add((words[at]! / 2 ** 32) | 0);
        }
      }),
    );
  }
  return runs;
}

/** A sentence of one or two words, as one of this record's. */
function shortMarks(recordId: string, words: readonly number[]): number[] {
  if (!words.length) return [];
  return runsOf([markOf(`in ${recordId}`), ...words], words.length + 1);
}

function nameMark(name: string): number {
  return markOf(`name ${referenceKey(name)}`);
}

/** 53 bits out of the added numbers and their order (cyrb53). */
function combined(
  seed: number,
  numbers: (add: (each: number) => void) => void,
): number {
  let a = 0xdeadbeef ^ seed;
  let b = 0x41c6ce57 ^ seed;
  numbers((each) => {
    a = Math.imul(a ^ each, 2654435761);
    b = Math.imul(b ^ each, 1597334677);
  });
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

// ── The secret texts of a world ──

interface EntryKey {
  source: string;
  partId: string;
  field: string;
  chunk: number;
}

/**
 * Every text of the world that readers can't open, some at a time. Members'
 * notes are left out: they are private to who wrote them, also from the
 * author who reads the preview.
 */
async function* secretTexts(
  tx: Tx,
  projectId: string,
): AsyncGenerator<SecretText[]> {
  const secretRecords = (
    await tx.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT "recordId" AS "id" FROM "search_entries"
      WHERE "projectId" = ${projectId} AND "isName" AND "secret"
        AND "source" IN ('entities', 'lore_articles', 'timeline_events', 'eras', 'quests')
      UNION
      SELECT "partId" FROM "search_entries"
      WHERE "projectId" = ${projectId} AND "source" = 'map_layers' AND "secret"`
  ).map(({ id }) => id);
  const keys = await tx.$queryRaw<EntryKey[]>`
    SELECT "source", "partId", "field", "chunk" FROM "search_entries"
    WHERE "projectId" = ${projectId} AND "source" <> 'member_notes' AND (
      "secret" OR ("authorsOnly" AND NOT "isName")
      OR "source" = 'text_sections'
      OR "recordId" = ANY(${secretRecords}::text[])
      OR "gates" && ${secretRecords}::text[])`;
  for (const some of inBatches(keys, 500)) {
    yield await tx.$queryRaw<SecretText[]>`
      SELECT s."recordId", s."isName", s."text" FROM "search_entries" s
      JOIN unnest(
        ${some.map(({ source }) => source)}::text[],
        ${some.map(({ partId }) => partId)}::text[],
        ${some.map(({ field }) => field)}::text[],
        ${some.map(({ chunk }) => chunk)}::int[]
      ) AS k("source", "partId", "field", "chunk")
        USING ("source", "partId", "field", "chunk")`;
  }
}
