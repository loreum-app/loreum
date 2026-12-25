import { referenceKey, splitTarget } from "@loreum/references";
import type {
  FieldDefinition,
  ImportChoices,
  ImportKind,
  ImportRecordPreview,
  ImportReview,
  ImportWarning,
  LoreInfoboxField,
  SecretSectionInput,
} from "@loreum/types";
import { PROSE_MAX } from "../../common/prose-limits";
import { INFOBOX_LIMITS } from "../../lore/dto/lore-infobox-field.dto";
import {
  linkedKey,
  picturesIn,
  replacePictures,
  type Proposal,
} from "../proposal";
import { newSectionId } from "../text/hidden-parts";
import {
  decide,
  isToSave,
  type PlannedRecord,
  type SavedRecord,
} from "./decide";
import { TypeFields } from "./fields";
import type { BuiltInKind, WorldSnapshot } from "./world-snapshot";

/** The most other names of an entity that come from one import. */
const OTHER_NAMES_MAX = 40;
/** The most warnings of the plan that are listed one by one. */
const WARNINGS_MAX = 200;
/** The longest summary; past it, the rest is in the text. */
const SUMMARY_MAX = 1_000;

export interface EntityContents {
  type: "entity";
  summary: string;
  description: string;
  /** Values that fit no field. They follow the description. */
  extra: string;
  backstory: string;
  notes: string;
  secrets: string;
  sections: SecretSectionInput[];
  otherNames: string[];
  tags: string[];
  builtIn: Record<string, string>;
  custom: Record<string, unknown>;
  /** Numbers of pictures for the gallery. */
  gallery: { picture: number; caption: string }[];
}

export interface ArticleContents {
  type: "article";
  content: string;
  /** Facts that don't fit beside the article, and its other texts. */
  extra: string;
  sections: SecretSectionInput[];
  tags: string[];
  infobox: LoreInfoboxField[];
  category: string | null;
  /** The key of the article it is under. */
  parent: string | null;
}

export type RecordContents = EntityContents | ArticleContents;

/** A new type, or fields that a type gets, before its records are saved. */
export interface TypeChange {
  kind: ImportKind;
  /** Null for a type that the world doesn't have. */
  slug: string | null;
  /** Every field the type has afterwards. */
  fields: FieldDefinition[];
}

/**
 * Everything that saving would do, worked out from the proposal, the author's
 * choices, and the world. The review shows it, and saving carries it out.
 */
export class ImportPlan {
  readonly records: PlannedRecord[];
  readonly typeChanges: TypeChange[] = [];
  private readonly warnings: ImportWarning[] = [];
  private moreWarnings = 0;
  private readonly byKey: Map<string, PlannedRecord>;
  private readonly fieldsOf = new Map<ImportKind, TypeFields>();
  /** How many records have a name, as links compare names. */
  private readonly nameCounts = new Map<string, number>();
  /** The world's spelling of each tag, else the first one in the files. */
  private readonly tags = new Map<string, string>();

  constructor(
    private readonly proposal: Proposal,
    private readonly choices: ImportChoices,
    private readonly world: WorldSnapshot,
    saved: Record<string, SavedRecord> = {},
  ) {
    this.records = decide(proposal, choices, world, saved);
    this.byKey = new Map(this.records.map((r) => [r.proposed.key, r]));
    this.countNames();
    for (const tag of [
      ...world.tags,
      ...proposal.records.flatMap((r) => r.tags.map(shortTag)),
    ]) {
      const key = tag.toLowerCase();
      if (!this.tags.has(key)) this.tags.set(key, tag);
    }
    this.planFields();
    for (const record of this.records) this.leaveOutIfTooLong(record);
  }

  /** Leaves out a record with more words than a record can hold. */
  private leaveOutIfTooLong(record: PlannedRecord): void {
    if (!isToSave(record)) return;
    const { proposed } = record;
    const written =
      proposed.text.length +
      proposed.backstory.length +
      proposed.notes.length +
      Math.max(0, ...proposed.sections.map(({ body }) => body.length));
    // Names and picture ids are longer than what stands for them.
    if (written < PROSE_MAX / 4) return;
    const contents = this.contentsOf(record, () => "x".repeat(25));
    const texts = [
      ...contents.sections.map(({ body }) => body),
      ...(contents.type === "article"
        ? [joined([contents.content, contents.extra])]
        : []),
    ];
    if (texts.every(({ length }) => length <= PROSE_MAX)) return;
    record.action = "skip";
    this.warn({
      place: proposed.place,
      message: `${record.name} has more text than one record can hold, so it is left out. Split it into smaller ones.`,
    });
  }

  private countNames(): void {
    const kinds = new Map<string, Set<string>>();
    const add = (name: string, kind: string) => {
      const key = referenceKey(name);
      kinds.set(key, (kinds.get(key) ?? new Set()).add(kind));
    };
    for (const { name, kind } of this.world.records) add(name, kind ?? "");
    for (const record of this.records) {
      if (record.action === "skip") continue;
      add(record.name, record.kind);
      for (const other of record.proposed.otherNames) add(other, record.kind);
    }
    for (const [key, { size }] of kinds) this.nameCounts.set(key, size);
  }

  private planFields(): void {
    const values = new Map<ImportKind, PlannedRecord[]>();
    for (const record of this.records) {
      if (record.kind === "ARTICLE" || record.action === "skip") continue;
      values.set(record.kind, [...(values.get(record.kind) ?? []), record]);
    }
    for (const [kind, records] of values) {
      const type = this.typeOf(kind);
      const existing =
        type?.fields ?? this.world.fields[kind as BuiltInKind] ?? [];
      const fields = new TypeFields(
        kind,
        existing,
        this.world,
        (function* (plan: ImportPlan) {
          for (const { proposed } of records) yield* plan.plainFields(proposed);
        })(this),
      );
      this.fieldsOf.set(kind, fields);
      const isNew = kind.startsWith("TYPE:") && !type;
      if (isNew || fields.added.length) {
        this.typeChanges.push({
          kind,
          slug: type?.slug ?? null,
          fields: fields.fields,
        });
      }
      for (const { proposed, saved } of records) {
        if (saved) continue;
        const { rest } = fields.fit(this.plainFields(proposed));
        if (rest.length) {
          this.warn({
            place: proposed.place,
            message: `${rest.map(({ label }) => `"${label}"`).join(", ")} ${rest.length === 1 ? "doesn't" : "don't"} fit a field of ${proposed.name}, so ${rest.length === 1 ? "it is" : "they are"} added to the text.`,
          });
        }
      }
    }
  }

  private warn(warning: ImportWarning): void {
    if (this.warnings.length < WARNINGS_MAX) this.warnings.push(warning);
    else this.moreWarnings += 1;
  }

  private typeOf(kind: ImportKind) {
    return kind.startsWith("TYPE:")
      ? this.world.types.find(({ name }) => `TYPE:${name}` === kind)
      : undefined;
  }

  /** The fields with names in place of links, which fields can't hold. */
  private plainFields({ fields }: PlannedRecord["proposed"]) {
    return fields.map(({ label, value }) => ({
      label,
      value: value.replace(LINK, (_link, target: string, label?: string) => {
        const key = linkedKey(target);
        return label ?? (key && this.byKey.get(key)?.name) ?? target;
      }),
    }));
  }

  /** The numbers of the pictures that saving these records uploads. */
  picturesToSave(
    records: readonly PlannedRecord[] = this.records,
  ): Set<number> {
    const numbers = new Set<number>();
    if (this.choices.pictures === false) return numbers;
    for (const record of records) {
      if (!isToSave(record)) continue;
      for (const number of picturesOf(record)) {
        if (this.proposal.pictures[number]?.byteSize) numbers.add(number);
      }
    }
    return numbers;
  }

  review(hasRoomFor: (bytes: number) => boolean): ImportReview {
    const counts = new Map<
      ImportKind,
      { kind: ImportKind; create: number; update: number }
    >();
    let skipped = 0;
    for (const record of this.records) {
      if (record.action === "skip") skipped += 1;
      if (!isToSave(record)) continue;
      const count = counts.get(record.kind) ?? {
        kind: record.kind,
        create: 0,
        update: 0,
      };
      count[record.action === "update" ? "update" : "create"] += 1;
      counts.set(record.kind, count);
    }
    const pictures = [...this.picturesToSave()];
    const bytes = pictures.reduce(
      (total, number) => total + this.proposal.pictures[number]!.byteSize,
      0,
    );
    return {
      records: this.records.map(({ proposed, saved, ...record }) => ({
        key: proposed.key,
        name: record.name,
        kind: record.kind,
        group: proposed.group,
        place: proposed.place,
        secret: record.secret,
        secretSections:
          proposed.sections.length +
          (record.kind === "ARTICLE" && proposed.secrets ? 1 : 0),
        pictures: picturesOf({ proposed }).size,
        clash: record.clash,
        action: record.action,
        saved: saved !== null,
      })),
      counts: [...counts.values()].sort((a, b) => a.kind.localeCompare(b.kind)),
      skipped,
      newTypes: this.typeChanges
        .filter(({ kind, slug }) => slug === null && kind.startsWith("TYPE:"))
        .map(({ kind }) => kind.slice(5)),
      warnings: [...this.proposal.warnings, ...this.warnings],
      moreWarnings: this.proposal.moreWarnings + this.moreWarnings,
      pictures: { count: pictures.length, bytes, fit: hasRoomFor(bytes) },
    };
  }

  /** What an author looks at before saving, with pictures as their captions. */
  preview(key: string): ImportRecordPreview | null {
    const record = this.byKey.get(key);
    if (!record) return null;
    const contents = this.contentsOf(record, () => null);
    const { proposed } = record;
    const isEntity = contents.type === "entity";
    return {
      key,
      name: record.name,
      text: withoutMarkers(
        joined([
          // The fields are listed on their own, whether they fit or not.
          ...(isEntity
            ? [contents.description]
            : [contents.content, contents.extra]),
        ]),
      ),
      summary: isEntity ? contents.summary : "",
      backstory: isEntity ? contents.backstory : "",
      notes: isEntity ? contents.notes : "",
      secrets: [
        ...(isEntity && contents.secrets ? [contents.secrets] : []),
        ...contents.sections.map(({ body }) => body),
      ],
      otherNames: proposed.otherNames,
      tags: contents.tags,
      fields: this.plainFields(proposed),
    };
  }

  /**
   * A record as it is written into the world. `imageId` gives the id of an
   * uploaded picture, or null for one that isn't saved.
   */
  contentsOf(
    record: PlannedRecord,
    imageId: (picture: number) => string | null,
  ): RecordContents {
    const { proposed, kind } = record;
    const inline = (text: string) =>
      replacePictures(this.withNames(text), (picture, caption) => {
        const id = imageId(picture);
        return id ? `![${caption}](image:${id})` : caption;
      });
    const field = kind === "ARTICLE" ? "content" : "description";
    const sections = proposed.sections.map(({ id, body }) => ({
      id,
      field,
      body: inline(body),
    }));
    const tags = [
      ...new Set(
        proposed.tags
          .map(shortTag)
          .map((tag) => this.tags.get(tag.toLowerCase()) ?? tag),
      ),
    ];

    if (kind === "ARTICLE") {
      const facts = proposed.fields.map(({ label, value }) => ({
        label,
        value: inline(value).trim(),
      }));
      const fits = ({ label, value }: LoreInfoboxField, index: number) =>
        index < INFOBOX_LIMITS.fields &&
        label.length <= INFOBOX_LIMITS.label &&
        value.length <= INFOBOX_LIMITS.value;
      if (proposed.secrets) {
        sections.push({
          id: newSectionId(),
          field,
          body: inline(proposed.secrets),
        });
      }
      const shown = picturesIn(proposed.text);
      const cover = proposed.pictures
        .filter((picture) => !shown.includes(picture))
        .flatMap((picture) => {
          const id = imageId(picture);
          return id
            ? [`![${record.name.replace(/[[\]]/g, "")}](image:${id})`]
            : [];
        });
      const content = joined([
        ...cover,
        inline(proposed.summary),
        inline(proposed.text),
      ]);
      const extra = joined([
        textOfFacts(facts.filter((fact, index) => !fits(fact, index))),
        under("Backstory", inline(proposed.backstory)),
        under("Notes", inline(proposed.notes)),
        ...sections.slice(proposed.sections.length).map(({ id }) => marker(id)),
      ]);
      return {
        type: "article",
        content,
        extra,
        sections,
        tags,
        infobox: facts.filter(fits),
        category: proposed.category?.slice(0, 100) || null,
        parent: this.parentKeyOf(record),
      };
    }

    const gallery = new Map<number, string>();
    for (const picture of proposed.pictures) gallery.set(picture, "");
    const open = (text: string) =>
      replacePictures(this.withNames(text), (picture, caption) => {
        gallery.set(picture, gallery.get(picture) || caption);
        return "";
      })
        .replace(/[ \t]+$/gm, (spaces) => (spaces === "  " ? spaces : ""))
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    const fitted = this.fieldsOf.get(kind)?.fit(this.plainFields(proposed)) ?? {
      builtIn: {},
      custom: {},
      rest: this.plainFields(proposed),
    };
    const summary = this.withNames(proposed.summary);
    return {
      type: "entity",
      summary: summary.length > SUMMARY_MAX ? "" : summary,
      description: joined([
        summary.length > SUMMARY_MAX ? summary : "",
        open(proposed.text),
      ]),
      extra: textOfFacts(fitted.rest),
      backstory: open(proposed.backstory),
      notes: open(proposed.notes),
      secrets: inline(proposed.secrets),
      sections,
      otherNames: this.otherNamesOf(record),
      tags,
      builtIn: fitted.builtIn,
      custom: fitted.custom,
      gallery: [...gallery].map(([picture, caption]) => ({ picture, caption })),
    };
  }

  private otherNamesOf({ name, proposed }: PlannedRecord): string[] {
    const seen = new Set([referenceKey(name)]);
    return proposed.otherNames
      .filter((other) => {
        const key = referenceKey(other);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, OTHER_NAMES_MAX);
  }

  /** The article above this one, unless that would go round in a circle. */
  parentKeyOf(record: PlannedRecord): string | null {
    const above = (key: string | null) => {
      const parent = key === null ? undefined : this.byKey.get(key);
      return parent?.kind === "ARTICLE" &&
        (parent.action !== "skip" || parent.existing)
        ? parent
        : undefined;
    };
    const parent = above(record.proposed.parent);
    const seen = new Set([record]);
    for (let at = parent; at; at = above(at.proposed.parent)) {
      if (seen.has(at)) return null;
      seen.add(at);
    }
    return parent?.proposed.key ?? null;
  }

  /** The text with links to records of the import written by name. */
  private withNames(text: string): string {
    return text.replace(LINK, (link, target: string, label?: string) => {
      const key = linkedKey(target);
      if (key === null) return link;
      const record = this.byKey.get(key);
      if (!record) return label ?? "";
      // Nothing in the world has the name of a record that is left out.
      if (record.action === "skip" && !record.existing) {
        return label ?? record.name;
      }
      const written = this.targetOf(record);
      const words = label ?? record.name;
      return written === words ? `[[${written}]]` : `[[${written}|${words}]]`;
    });
  }

  private targetOf({ name, kind }: PlannedRecord): string {
    const isPlain =
      (this.nameCounts.get(referenceKey(name)) ?? 0) <= 1 &&
      splitTarget(name).prefix === null;
    return isPlain ? name : `${prefixOf(kind)}:${name}`;
  }
}

const shortTag = (tag: string) => tag.slice(0, 100);

const LINK = /\[\[([^[\]|]+)(?:\|([^[\]]*))?\]\]/g;

const PREFIXES: Partial<Record<ImportKind, string>> = {
  CHARACTER: "Character",
  LOCATION: "Location",
  ORGANIZATION: "Organization",
  ARTICLE: "Lore",
};
const prefixOf = (kind: ImportKind) => PREFIXES[kind] ?? kind.slice(5);

function picturesOf({
  proposed,
}: Pick<PlannedRecord, "proposed">): Set<number> {
  const texts = [
    proposed.text,
    proposed.backstory,
    proposed.notes,
    proposed.secrets,
    ...proposed.sections.map(({ body }) => body),
  ];
  return new Set([...proposed.pictures, ...texts.flatMap(picturesIn)]);
}

const marker = (id: string) => `<!-- loreum:section ${id} -->`;
const withoutMarkers = (text: string) =>
  text
    .replace(/^<!-- loreum:section [a-z0-9]+ -->$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
export const joined = (parts: readonly string[]) =>
  parts.filter(Boolean).join("\n\n");
const under = (heading: string, text: string) =>
  text ? `## ${heading}\n\n${text}` : "";
export const textOfFacts = (
  facts: readonly { label: string; value: string }[],
) =>
  facts
    .map(({ label, value }) => `**${label.replace(/\*/g, "")}:** ${value}`)
    .join("\n\n");
