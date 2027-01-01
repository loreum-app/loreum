import { createHash } from "node:crypto";
import {
  NameFinder,
  parseReferences,
  placeContext,
  referenceKey,
  sentenceAround,
  type SearchedName,
  type Sentence,
} from "@loreum/references";
import type {
  ReferenceTarget,
  UnlinkedNameCandidate,
  UnlinkedNameReader,
  UnlinkedNameWarning,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import type { Visibility } from "../world-access/visibility";
import { isReferenceSafeName } from "./name-rules";
import { baseReferenceField, isPublicReferenceField } from "./public-fields";
import {
  accepts,
  entityTarget,
  eventTarget,
  interpret,
  loadPrefixes,
  loreTarget,
  parentheticalAlias,
  questTarget,
  type ProjectPrefixes,
  type SourceModel,
  type SourceText,
} from "./reference-index";
import { ownPrefix } from "./reference-rewrite";
import type { Slices } from "./scan-turns";

type Db = Prisma.TransactionClient;

export interface Source {
  model: SourceModel;
  id: string;
}

/** One name of a record. */
interface RecordName extends SearchedName {
  target: ReferenceTarget;
  /** The whole name a link is written with; `name` can be a part of it. */
  full: string;
  /** Null for a record's main name. */
  nameId: string | null;
  secret: boolean;
}

/** One record that a place may name, and the link that would say so. */
export interface Candidate {
  target: ReferenceTarget;
  /** The name that is written there. */
  found: RecordName;
  link: { text: string; name: RecordName } | null;
  noLink: UnlinkedNameCandidate["noLink"];
}

/** A text to look for names in; a title is one only for the check of events. */
export interface SearchedText extends SourceText {
  isTitle?: true;
}

/** A place in one of a record's texts. */
export interface Place {
  id: string;
  /** What a dismissal of the place is kept by. */
  hash: string;
  /** The places of the record that read the same, this one among them. */
  alike: number;
  text: SearchedText;
  start: number;
  end: number;
  sure: boolean;
  /** Everyone it may name. Many places share a list. */
  candidates: readonly Candidate[];
}

/** What is known of a list of names that were found together. */
interface NameList {
  records: ReadonlySet<string>;
  /** By the words they were found as. */
  candidates: Map<string, Candidate[]>;
}

export const recordKey = (record: { model: string; id: string }) =>
  `${record.model}:${record.id}`;

const hashOf = (...parts: string[]) =>
  createHash("sha256")
    .update(parts.join("\n"))
    .digest("base64url")
    .slice(0, 22);

export const nameHash = (name: string) => hashOf("name", referenceKey(name));

export interface PlaceAddress {
  source: Source;
  hash: string;
}

/** The parts of a place's id, or null when it isn't one. */
export function placeAddress(id: string): PlaceAddress | null {
  const match = /^([A-Za-z]+)\.([\w-]+)\.([\w-]{22})\.\d+$/.exec(id);
  return match
    ? {
        source: { model: match[1] as SourceModel, id: match[2]! },
        hash: match[3]!,
      }
    : null;
}

/** Every name of a world's records, ready to be looked for. */
export class WorldNames {
  private readonly finder = new NameFinder<RecordName>();
  private readonly byRecord = new Map<string, RecordName[]>();
  /** The records that answer to a whole name. */
  private readonly byKey = new Map<string, Map<string, ReferenceTarget>>();
  private readonly lists = new WeakMap<readonly RecordName[], NameList>();
  private readonly written = new Map<RecordName, string | null>();

  private constructor(private readonly prefixes: ProjectPrefixes) {}

  private *add(names: RecordName[]): Generator<void, void> {
    for (const [index, name] of names.entries()) {
      if (index % 2_000 === 0) yield;
      const own = this.byRecord.get(name.id);
      if (own) own.push(name);
      else this.byRecord.set(name.id, [name]);
      if (name.name !== name.full) continue;
      const key = referenceKey(name.full);
      const records = this.byKey.get(key) ?? new Map();
      this.byKey.set(key, records.set(name.id, name.target));
    }
    yield* this.finder.add(names);
  }

  static async load(
    db: Db,
    projectId: string,
    slices: Slices,
    options: { includeQuests: boolean },
  ): Promise<WorldNames> {
    const [entities, lore, events, quests, prefixes] = await Promise.all([
      db.entity.findMany({
        where: { projectId },
        select: {
          id: true,
          name: true,
          slug: true,
          type: true,
          summary: true,
          imageUrl: true,
          item: {
            select: {
              itemTypeId: true,
              itemType: { select: { slug: true, name: true } },
            },
          },
          names: { select: { id: true, name: true, secret: true } },
        },
      }),
      db.loreArticle.findMany({
        where: { projectId },
        select: { id: true, title: true, slug: true },
      }),
      db.timelineEvent.findMany({
        where: { projectId },
        select: { id: true, name: true, description: true },
      }),
      options.includeQuests
        ? db.quest.findMany({
            where: { projectId },
            select: { id: true, name: true, slug: true, summary: true },
          })
        : [],
      loadPrefixes(db, projectId),
    ]);

    const names: RecordName[] = [];
    const add = (
      target: ReferenceTarget,
      full: string,
      nameId: string | null = null,
      secret = false,
    ) => {
      const name = {
        id: recordKey(target),
        target,
        full,
        nameId,
        secret,
        thing: target.kind === "ITEM" || target.kind === "ORGANIZATION",
      };
      names.push({ ...name, name: full });
      const alias = parentheticalAlias(full);
      if (alias) names.push({ ...name, name: alias });
    };
    for (const { item, names: others, ...entity } of entities) {
      const target = entityTarget({
        ...entity,
        itemTypeId: item?.itemTypeId ?? null,
        itemTypeSlug: item?.itemType?.slug ?? null,
        itemTypeName: item?.itemType?.name ?? null,
        matchedName: entity.name,
      });
      add(target, entity.name);
      for (const { id, name, secret } of others) add(target, name, id, secret);
    }
    for (const article of lore) add(loreTarget(article), article.title);
    for (const event of events) add(eventTarget(event), event.name);
    for (const quest of quests) add(questTarget(quest), quest.name);
    const world = new WorldNames(prefixes);
    await slices.run(world.add(names));
    return world;
  }

  target(record: { model: string; id: string }): ReferenceTarget | null {
    return this.byRecord.get(recordKey(record))?.[0]?.target ?? null;
  }

  /** The names of the record with this key, the main one first. */
  namesOf(key: string): readonly RecordName[] {
    return this.byRecord.get(key) ?? [];
  }

  /** Finds one record's names: a quick test before every name is looked for. */
  finderOf(record: { model: string; id: string }): NameFinder {
    return new NameFinder(this.byRecord.get(recordKey(record)) ?? []);
  }

  /**
   * The names written in a record's texts, its own left out. Give it every
   * text of the record, because an id counts the places that read the same.
   */
  *find(source: Source, texts: SearchedText[]): Generator<void, Place[]> {
    const own = recordKey(source);
    const alike = new Map<string, Place[]>();
    const places: Place[] = [];
    for (const text of texts) {
      if (!text.text) continue;
      const field = text.sectionId ? text.field : withoutIndex(text.field);
      const found = yield* this.finder.search(text.text, text);
      for (const [index, { names, ...at }] of found.entries()) {
        if (index % 200 === 199) yield;
        const list = this.listOf(names);
        if (list.records.has(own)) continue;
        const context = placeContext(text.text, at);
        const hash = hashOf("place", own, field, context);
        const same = alike.get(hash) ?? [];
        const place = {
          ...at,
          text,
          hash,
          id: `${source.model}.${source.id}.${hash}.${same.length}`,
          alike: 1,
          candidates: this.candidatesFor(
            names,
            text.text.slice(at.start, at.end),
          ),
        };
        same.push(place);
        alike.set(hash, same);
        places.push(place);
      }
    }
    for (const same of alike.values()) {
      for (const place of same) place.alike = same.length;
    }
    return places;
  }

  private listOf(names: readonly RecordName[]): NameList {
    let list = this.lists.get(names);
    if (!list) {
      list = {
        records: new Set(names.map(({ id }) => id)),
        candidates: new Map(),
      };
      this.lists.set(names, list);
    }
    return list;
  }

  private candidatesFor(
    names: readonly RecordName[],
    words: string,
  ): Candidate[] {
    const { candidates } = this.listOf(names);
    let list = candidates.get(words);
    if (!list) {
      list = namesByRecord(names).map((found) => ({
        target: found.target,
        found,
        ...this.linkTo(found, words),
      }));
      candidates.set(words, list);
    }
    return list;
  }

  /** Whether a text already holds a link to the record. */
  isLinkedIn(text: string, record: ReferenceTarget): boolean {
    const keys = new Set(
      (this.byRecord.get(recordKey(record)) ?? []).map(({ name }) =>
        referenceKey(name),
      ),
    );
    return parseReferences(text).some((reference) => {
      const { key, matcher } = interpret(reference.target, this.prefixes);
      return keys.has(key) && accepts(matcher, record);
    });
  }

  /**
   * A link that reads as `words` and names the record alone. It uses the name
   * that was found, or another open name when several records have that one.
   */
  private linkTo(
    found: RecordName,
    words: string,
  ): Pick<Candidate, "link" | "noLink"> {
    const others = (this.byRecord.get(found.id) ?? []).filter(
      (name) => !name.secret && name.name === name.full,
    );
    let shared = false;
    for (const name of [found, ...others]) {
      const target = this.targetFor(name);
      if (target === null) {
        shared ||= isReferenceSafeName(name.full);
        continue;
      }
      const text = target === words ? `[[${words}]]` : `[[${target}|${words}]]`;
      if (readsAs(text, target, words)) {
        return { link: { text, name }, noLink: null };
      }
    }
    return { link: null, noLink: shared ? "shared" : "brackets" };
  }

  /** What a link has to say to mean this record alone, by this name. */
  private targetFor(name: RecordName): string | null {
    let written = this.written.get(name);
    if (written === undefined) {
      const { target, full } = name;
      written = isReferenceSafeName(full)
        ? ([full, `${ownPrefix(target)}:${full}`].find((text) =>
            this.namesOnly(text, name.id),
          ) ?? null)
        : null;
      this.written.set(name, written);
    }
    return written;
  }

  private namesOnly(written: string, id: string): boolean {
    const { key, matcher } = interpret(written, this.prefixes);
    let named = false;
    for (const [other, record] of this.byKey.get(key) ?? []) {
      if (!accepts(matcher, record)) continue;
      if (other !== id) return false;
      named = true;
    }
    return named;
  }
}

/** Whether a text is one link, with this target and these words. */
function readsAs(text: string, target: string, words: string): boolean {
  const [link, ...others] = parseReferences(text);
  return (
    !!link &&
    !others.length &&
    link.start === 0 &&
    link.end === text.length &&
    link.target === target &&
    (link.label ?? link.target) === words
  );
}

/**
 * An infobox value's index moves when a row is added before it, so it is no
 * part of a place's address. Cards and lines have ids of their own.
 */
const withoutIndex = (field: string) =>
  field.startsWith("infobox.") ? baseReferenceField(field) : field;

/** One name for each record, the main one where it has several that match. */
function namesByRecord(names: readonly RecordName[]): RecordName[] {
  const chosen = new Map<string, RecordName>();
  for (const name of names) {
    const other = chosen.get(name.id);
    if (!other || (other.nameId !== null && name.nameId === null)) {
      chosen.set(name.id, name);
    }
  }
  return [...chosen.values()];
}

export const sentenceOf = ({ text, start, end }: Place): Sentence =>
  sentenceAround(text.text, { start, end });

/** The world's records as its players and the public see them. */
export class WorldReaders {
  constructor(
    private readonly publicReader: Visibility,
    private readonly player: Visibility,
    /** Records and sections that some player was shown. */
    private readonly shown: ReadonlySet<string>,
    /** Characters that a player plays, whose secrets the player reads. */
    private readonly played: ReadonlySet<string>,
    /** Scenes whose manuscript the world's readers can read. */
    private readonly published: ReadonlySet<string>,
    /** Nobody but its players reads the world. */
    private readonly isPrivate: boolean,
  ) {}

  /** Whether anyone who reads the world sees one record and not the other. */
  seeOnly(
    seen: { model: string; id: string },
    other: { model: string; id: string },
  ): boolean {
    const readers = this.isPrivate
      ? [this.player]
      : [this.publicReader, this.player];
    return readers.some(
      (reader) =>
        !this.hidesRecord(reader, seen) && this.hidesRecord(reader, other),
    );
  }

  private hidesRecord(
    reader: Visibility,
    { model, id }: { model: string; id: string },
  ): boolean {
    // Quests are never on the public wiki, secret or not.
    if (model === "Quest" && reader === this.publicReader) return false;
    return reader.hides(id);
  }

  /** What a link at a place would tell the people who can read the text. */
  judge(
    source: Source,
    text: SourceText,
    { target, found, link, noLink }: Candidate,
  ): {
    link: Candidate["link"];
    noLink: Candidate["noLink"];
    warning: UnlinkedNameWarning | null;
  } {
    if (!link) return { link, noLink, warning: null };
    const told: [UnlinkedNameReader, Visibility][] = [];
    if (this.publicReads(source, text))
      told.push(["public", this.publicReader]);
    if (this.playersRead(source, text)) told.push(["players", this.player]);
    const hidden = told.flatMap(([name, reader]) => {
      const what = this.hides(reader, target, found);
      return what ? [{ name, what }] : [];
    });
    const warning = hidden.length
      ? {
          hidden: hidden.some(({ what }) => what === "record")
            ? ("record" as const)
            : ("name" as const),
          readers: hidden.map(({ name }) => name),
        }
      : null;
    // A link by another name would say whose secret name the words are.
    const givesAway =
      link.name !== found &&
      told.some(
        ([, reader]) =>
          found.secret ||
          this.hides(reader, target, found) === "name" ||
          this.hides(reader, target, link.name) === "name",
      );
    return givesAway
      ? { link: null, noLink: "hidden", warning }
      : { link, noLink: null, warning };
  }

  private hides(
    reader: Visibility,
    target: ReferenceTarget,
    { nameId }: RecordName,
  ): "record" | "name" | null {
    if (this.hidesRecord(reader, target)) return "record";
    const hidden = nameId
      ? reader.hides(nameId)
      : reader.hidden?.asOf.has(target.id);
    return hidden ? "name" : null;
  }

  private publicReads({ model, id }: Source, text: SourceText): boolean {
    if (text.sectionId || this.publicReader.hides(id)) return false;
    if (model === "Scene" && text.field === "content") {
      return this.published.has(id);
    }
    return isPublicReferenceField(model, text.field);
  }

  /** Whether any player reads it, whatever the others see. */
  private playersRead({ model, id }: Source, text: SourceText): boolean {
    if (text.sectionId) return this.shown.has(text.sectionId);
    if (model === "Entity" && text.field === "secrets") {
      return this.played.has(id);
    }
    if (model === "Scene" && text.field === "content") {
      return (
        this.player.readsStoryboard &&
        this.published.has(id) &&
        !this.player.hides(id)
      );
    }
    const open =
      isPublicReferenceField(model, text.field) ||
      (model === "Quest" && text.field === "summary");
    return (
      open &&
      (!this.player.hides(id) || this.shown.has(id) || this.played.has(id))
    );
  }
}
