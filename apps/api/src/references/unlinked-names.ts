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
  name: string;
  link: { text: string; name: RecordName } | null;
}

/** A place in one of a record's texts. */
export interface Place {
  id: string;
  /** What a dismissal of the place is kept by. */
  hash: string;
  text: SourceText;
  start: number;
  end: number;
  sure: boolean;
  candidates: Candidate[];
}

/** Found, but not yet told apart from the other places of the record. */
interface FoundPlace {
  text: SourceText;
  start: number;
  end: number;
  sure: boolean;
  names: RecordName[];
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
  private readonly finder: NameFinder<RecordName>;
  private readonly byRecord = new Map<string, RecordName[]>();
  /** The records that answer to a whole name. */
  private readonly byKey = new Map<string, Map<string, ReferenceTarget>>();

  private constructor(
    names: RecordName[],
    private readonly prefixes: ProjectPrefixes,
  ) {
    for (const name of names) {
      const own = this.byRecord.get(name.id);
      if (own) own.push(name);
      else this.byRecord.set(name.id, [name]);
      if (name.name !== name.full) continue;
      const key = referenceKey(name.full);
      const records = this.byKey.get(key) ?? new Map();
      this.byKey.set(key, records.set(name.id, name.target));
    }
    this.finder = new NameFinder(names);
  }

  static async load(
    db: Db,
    projectId: string,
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
    return new WorldNames(names, prefixes);
  }

  target(record: { model: string; id: string }): ReferenceTarget | null {
    return this.byRecord.get(recordKey(record))?.[0]?.target ?? null;
  }

  /** Finds one record's names: a quick test before every name is looked for. */
  finderOf(record: { model: string; id: string }): NameFinder {
    return new NameFinder(this.byRecord.get(recordKey(record)) ?? []);
  }

  /** The names written in a record's texts, its own left out. */
  find(source: Source, texts: SourceText[]): FoundPlace[] {
    const own = recordKey(source);
    return texts.flatMap((text) =>
      text.text
        ? this.finder
            .find(text.text)
            .filter(({ names }) => names.every(({ id }) => id !== own))
            .map((place) => ({ ...place, text }))
        : [],
    );
  }

  /**
   * The places with their ids. Give it every place of the record, because an
   * id counts the places that read the same.
   */
  identify(source: Source, found: FoundPlace[]): Place[] {
    const same = new Map<string, number>();
    return found.map(({ names, ...place }) => {
      const field = place.text.sectionId
        ? place.text.field
        : withoutIndex(place.text.field);
      const hash = hashOf(
        "place",
        recordKey(source),
        field,
        placeContext(place.text.text, place),
      );
      const nth = same.get(hash) ?? 0;
      same.set(hash, nth + 1);
      const words = place.text.text.slice(place.start, place.end);
      return {
        ...place,
        id: `${source.model}.${source.id}.${hash}.${nth}`,
        hash,
        candidates: namesByRecord(names).map((name) => ({
          target: name.target,
          name: name.name,
          link: this.linkTo(name, words),
        })),
      };
    });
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
  private linkTo(found: RecordName, words: string): Candidate["link"] {
    const others = (this.byRecord.get(found.id) ?? []).filter(
      (name) => !name.secret && name.name === name.full,
    );
    for (const name of [found, ...others]) {
      const target = this.targetFor(name);
      if (target === null) continue;
      const text = target === words ? `[[${words}]]` : `[[${target}|${words}]]`;
      return { text, name };
    }
    return null;
  }

  private targetFor({ id, target, full }: RecordName): string | null {
    if (!isReferenceSafeName(full)) return null;
    for (const written of [full, `${ownPrefix(target)}:${full}`]) {
      const { key, matcher } = interpret(written, this.prefixes);
      const named = [...(this.byKey.get(key) ?? [])].filter(([, record]) =>
        accepts(matcher, record),
      );
      if (named.length === 1 && named[0]![0] === id) return written;
    }
    return null;
  }
}

/**
 * An infobox value's index moves when a row is added before it, so it is no
 * part of a place's address. Cards and lines have ids of their own.
 */
const withoutIndex = (field: string) =>
  field.startsWith("infobox.") ? baseReferenceField(field) : field;

/** One name for each record, the main one where it has several that match. */
function namesByRecord(names: RecordName[]): RecordName[] {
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
    /** Scenes whose manuscript is on the public wiki. */
    private readonly published: ReadonlySet<string>,
  ) {}

  /** Null when the link tells no one anything they can't see. */
  warningFor(
    source: Source,
    text: SourceText,
    { target, link }: Candidate,
  ): UnlinkedNameWarning | null {
    if (!link) return null;
    const hiddenFrom = (reader: Visibility): "record" | "name" | null => {
      // Quests are never on the public wiki, secret or not.
      if (target.model === "Quest" && reader === this.publicReader) return null;
      if (reader.hides(target.id)) return "record";
      const { nameId } = link.name;
      const hidden = nameId
        ? reader.hides(nameId)
        : reader.hidden?.asOf.has(target.id);
      return hidden ? "name" : null;
    };
    const told: [UnlinkedNameReader, "record" | "name"][] = [];
    if (this.publicReads(source, text)) {
      const hidden = hiddenFrom(this.publicReader);
      if (hidden) told.push(["public", hidden]);
    }
    if (this.playersRead(source, text)) {
      const hidden = hiddenFrom(this.player);
      if (hidden) told.push(["players", hidden]);
    }
    if (!told.length) return null;
    return {
      hidden: told.some(([, hidden]) => hidden === "record")
        ? "record"
        : "name",
      readers: told.map(([reader]) => reader),
    };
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
    const open =
      isPublicReferenceField(model, text.field) ||
      (model === "Quest" && text.field === "summary");
    return (
      open &&
      (!this.player.hides(id) || this.shown.has(id) || this.played.has(id))
    );
  }
}
