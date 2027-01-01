import { withDatesInWords } from "./written-dates";
import { formatFieldValue, isTableRows } from "@loreum/references";
import {
  partNouns,
  QUEST_REF_TARGET,
  WORK_FORMAT_RULES,
  type FieldDefinition,
  type TableRow,
  type HistoryChange,
  type HistoryOperation,
  type HistoryRecord,
  type RelationshipFamily,
  type WorkFormat,
} from "@loreum/types";

/**
 * Plain-language descriptions of ledger entries for the change history: what
 * record an entry is about, one sentence saying what it did, and the field
 * changes behind that sentence. Works from the entry's beforeData/afterData
 * display snapshots (see viewOf in record-snapshot.ts), including snapshots
 * written by older versions of the ledger, and never returns ids or JSON.
 */

type View = Record<string, unknown>;

export interface DescribableEntry {
  operation: HistoryOperation;
  targetModel: string;
  targetId: string;
  beforeData: unknown;
  afterData: unknown;
}

export interface DescribeContext {
  /**
   * Custom field definitions: a built-in entity type's ("CHARACTER") keyed by
   * that type, a custom entity type's keyed by its id.
   */
  fieldSchemas: ReadonlyMap<string, FieldDefinition[]>;
  /** Entity and quest names by id, for entity_ref custom field values. */
  entityNames: ReadonlyMap<string, string>;
  /**
   * Formats of works, by the work's id and by the ids of its chapters, for
   * naming a work's parts. A work that is gone is absent, and its parts are
   * called chapters.
   */
  formats: ReadonlyMap<string, WorkFormat>;
  /** The world's "Use pronouns" setting; while off, pronoun values are not reported. */
  usePronouns: boolean;
}

export interface EntryDescription {
  record: HistoryRecord;
  summary: string;
  changes: HistoryChange[];
}

/** A change, plus whether it only follows from another one in the entry. */
interface Found {
  change: HistoryChange;
  /** E.g. the next image becoming the profile image when the profile image is removed. */
  consequence?: boolean;
  /**
   * The table field a change was made in, with one sentence for all of that
   * table's changes in the entry, so an entry that changed only the table
   * reads as one sentence about it.
   */
  table?: { field: string; label: string; summary: string };
}

// ── Field catalog ─────────────────────────────────────────────────────────

type Options = Record<string, string>;

type FieldSpec =
  | {
      type: "short";
      label: string;
      /** Labels for stored values; other values are shown as stored. */
      options?: Options | ((view: View) => Options | undefined);
      /** Not reported when one of these fields changed in the same entry. */
      hiddenWith?: string[];
    }
  | { type: "long"; label: string }
  | {
      type: "boolean";
      label: string;
      /** Summaries for turning the flag on and off, in place of "Changed …". */
      summaries?: { on: string; off: string };
    }
  /** A setting turned on or off, described by what turning it did. */
  | { type: "switch"; label: string; on: string; off: string }
  /** A reference stored as `<key>Id`, shown by the name stored under `<key>`. */
  | { type: "ref"; label: string; noun: string }
  | {
      type: "list";
      label: string;
      noun: [string, string];
      hiddenWith?: string[];
    }
  /** A change fully described by `summary`, with no values worth showing. */
  | {
      type: "other";
      label: string;
      summary: string | ((after: View) => string);
      hiddenWith?: string[];
    }
  | { type: "hidden" }
  | { type: "gallery" }
  | { type: "customFields" }
  | { type: "infobox" }
  | { type: "fieldSchema" };

// Labels for built-in choices. The stored values are the API's; the labels
// match the app's (apps/web/lib/entity-options.ts, the work and scene status
// pickers, the timeline event and style guide forms). Older data and MCP
// writes can hold other text, which is shown as stored.
const CHARACTER_STATUS: Options = {
  alive: "Alive",
  deceased: "Deceased",
  unknown: "Unknown",
  dormant: "Dormant",
  distributed: "Distributed",
};
const ORGANIZATION_STATUS: Options = {
  active: "Active",
  dissolved: "Dissolved",
  underground: "Underground",
  emerging: "Emerging",
};
const CHARACTER_SPECIES: Options = {
  human: "Human",
  synth: "Synth",
  ai: "AI",
  hybrid: "Hybrid",
};

/**
 * The label of a stored value, if it is a built-in choice. The value can be
 * any text a person wrote, such as "constructor", so only the map's own keys
 * count.
 */
function optionLabel(
  options: Options | undefined,
  value: string,
): string | undefined {
  return options && Object.hasOwn(options, value) ? options[value] : undefined;
}

/** A character's species as the app shows it. */
export function speciesName(species: string): string {
  return optionLabel(CHARACTER_SPECIES, species) ?? species;
}

const CHARACTER_ROLE: Options = {
  protagonist: "Protagonist",
  antagonist: "Antagonist",
  deuteragonist: "Deuteragonist",
  supporting: "Supporting",
  minor: "Minor",
};
const LOCATION_CONDITION: Options = {
  ruins: "Ruins",
  partially_restored: "Partially restored",
  functional: "Functional",
  fortified: "Fortified",
  overgrown: "Overgrown",
  contested: "Contested",
};
const SIGNIFICANCE: Options = {
  minor: "Minor",
  moderate: "Moderate",
  major: "Major",
  critical: "Critical",
};
const WORK_STATUS: Options = {
  concept: "Concept",
  outlining: "Outlining",
  drafting: "Drafting",
  revision: "Revision",
  complete: "Complete",
};
const WORK_FORMAT: Options = Object.fromEntries(
  Object.entries(WORK_FORMAT_RULES).map(([format, { label }]) => [
    format,
    label,
  ]),
);
const DRAFT_STATUS: Options = {
  outline: "Outline",
  drafting: "Drafting",
  revising: "Revising",
  final: "Final",
};
const POV: Options = {
  first: "First person",
  second: "Second person",
  "third-limited": "Third person (limited)",
  "third-omniscient": "Third person (omniscient)",
};
const TENSE: Options = { past: "Past tense", present: "Present tense" };
const VISIBILITY: Options = {
  PRIVATE: "Private",
  PUBLIC: "Public",
  UNLISTED: "Unlisted",
};
const CREDIT_KIND: Options = {
  NONE: "Anonymous",
  PROFILE: "Your public profile",
  CUSTOM: "Custom name",
};
const RELATIONSHIP_MEANING: Options = {
  needs: "Needs",
  strong_against: "Strong against",
};
const RELATIONSHIP_KIND: Options = {
  general: "General",
  membership: "Membership",
};
export const RELATIONSHIP_FAMILY: Record<RelationshipFamily, string> = {
  parent: "Parent",
  adoptive_parent: "Adoptive parent",
  step_parent: "Stepparent",
  foster_parent: "Foster parent",
  other_parent: "Other parent",
  child: "Child",
  adoptive_child: "Adopted child",
  step_child: "Stepchild",
  foster_child: "Foster child",
  other_child: "Other child",
  partner: "Partner",
  sibling: "Sibling",
  none: "Not family",
};
const QUEST_STATUS: Options = {
  PLANNED: "Planned",
  ACTIVE: "Active",
  COMPLETED: "Completed",
  FAILED: "Failed",
  ABANDONED: "Abandoned",
};
const FACT_TYPE: Options = {
  BOOLEAN: "Yes/no",
  NUMBER: "Number",
  TEXT: "Text",
};
const TIMELINE_MODE: Options = { standard: "Standard", custom: "Custom" };

/** What people call a field of a record listed in FIELDS. */
export function fieldLabel(model: string, field: string): string {
  const spec = FIELDS[model]?.[field];
  return spec && "label" in spec ? spec.label : field;
}

const short = (
  label: string,
  options?: Extract<FieldSpec, { type: "short" }>["options"],
  hiddenWith?: string[],
): FieldSpec => ({ type: "short", label, options, hiddenWith });
const long = (label: string): FieldSpec => ({ type: "long", label });
const ref = (label: string, noun: string): FieldSpec => ({
  type: "ref",
  label,
  noun,
});
const list = (
  label: string,
  one: string,
  many: string,
  hiddenWith?: string[],
): FieldSpec => ({
  type: "list",
  label,
  noun: [one, many],
  hiddenWith,
});
const other = (
  label: string,
  summary: string,
  hiddenWith?: string[],
): FieldSpec => ({ type: "other", label, summary, hiddenWith });
const POSITION_LABEL = "Position";
const position: FieldSpec = {
  type: "other",
  label: POSITION_LABEL,
  summary: "Changed the position",
};
const hidden: FieldSpec = { type: "hidden" };
const secret: FieldSpec = {
  type: "boolean",
  label: "Secret",
  summaries: { on: "Marked as secret", off: "Unmarked as secret" },
};
/** The grants about the record and its parts; see grantEntryView. */
const KNOWN_BY = list("Who knows this", "reveal", "reveals");
const sheetOnWiki: FieldSpec = {
  type: "switch",
  label: "Sheet on the public wiki",
  on: "Showed the sheet on the public wiki",
  off: "Hid the sheet from the public wiki",
};
const actsAsCharacter: FieldSpec = {
  type: "switch",
  label: "Are characters",
  on: "Marked the type as characters",
  off: "Stopped marking the type as characters",
};

/**
 * Fields in the order each record shows them. Fields of a model that are not
 * listed are still reported, under a label made from their name.
 */
const FIELDS: Record<string, Record<string, FieldSpec>> = {
  Entity: {
    name: short("Name"),
    secret,
    knownBy: KNOWN_BY,
    names: list("Other names", "other name", "other names"),
    statuses: list("Status changes", "status change", "status changes"),
    itemType: ref("Type", "entity type"),
    summary: long("Summary"),
    status: short("Status", (view) =>
      view.type === "ORGANIZATION" ? ORGANIZATION_STATUS : CHARACTER_STATUS,
    ),
    species: short("Species", CHARACTER_SPECIES),
    age: short("Age"),
    gender: short("Gender"),
    pronouns: short("Pronouns"),
    role: short("Narrative role", CHARACTER_ROLE),
    region: short("Region"),
    condition: short("Condition", LOCATION_CONDITION),
    territory: short("Territory"),
    parentOrg: ref("Parent organization", "organization"),
    map: ref("Map", "map"),
    x: { type: "other", label: "Map position", summary: "Moved the map pin" },
    y: { type: "other", label: "Map position", summary: "Moved the map pin" },
    description: long("Description"),
    ideology: long("Ideology"),
    backstory: long("Backstory"),
    voiceNotes: long("Voice notes"),
    secrets: long("Secrets"),
    notes: long("Notes"),
    sections: list("Secret sections", "secret section", "secret sections"),
    sectionTexts: other("Secret section text", "Changed a secret section", [
      "sections",
    ]),
    members: list("Members", "member", "members"),
    tags: list("Tags", "tag", "tags"),
    images: { type: "gallery" },
    imageUrl: {
      type: "other",
      label: "Profile image",
      summary: "Changed the profile image",
      hiddenWith: ["images"],
    },
    icon: short("Icon"),
    customFields: { type: "customFields" },
    fields: { type: "customFields" },
  },
  Relationship: {
    sourceEntity: ref("From", "entity"),
    label: short("Label"),
    targetEntity: ref("To", "entity"),
    secret,
    knownBy: KNOWN_BY,
    kind: short("Kind", RELATIONSHIP_KIND),
    meaning: short("In a skill or tech tree", RELATIONSHIP_MEANING),
    targetLabel: short("Label (other side)"),
    family: short("Family tree", RELATIONSHIP_FAMILY),
    period: short("Period"),
    // Views recorded before 0.9.0 still carry the old flag.
    bidirectional: { type: "boolean", label: "Two-way" },
    description: long("Description"),
    metadata: {
      type: "other",
      label: "Metadata",
      summary: "Changed the metadata",
    },
  },
  LoreArticle: {
    title: short("Title"),
    secret,
    knownBy: KNOWN_BY,
    category: ref("Category", "lore category"),
    parentArticle: ref("Sub-article of", "lore article"),
    content: long("Content"),
    sections: list("Secret sections", "secret section", "secret sections"),
    sectionTexts: other("Secret section text", "Changed a secret section", [
      "sections",
    ]),
    infobox: { type: "infobox" },
    entities: list("Related entities", "related entity", "related entities"),
    tags: list("Tags", "tag", "tags"),
  },
  LoreCategory: { name: short("Name"), sortOrder: position },
  TimelineEvent: {
    name: short("Name"),
    secret,
    knownBy: KNOWN_BY,
    date: short("Date"),
    dateValue: short("Start value", undefined, ["date"]),
    endDate: short("End date"),
    endDateValue: short("End value", undefined, ["endDate"]),
    periodStart: short("Period start"),
    periodEnd: short("Period end"),
    significance: short("Significance", SIGNIFICANCE),
    era: ref("Era", "era"),
    location: ref("Location", "location"),
    description: long("Description"),
    sections: list("Secret sections", "secret section", "secret sections"),
    sectionTexts: other("Secret section text", "Changed a secret section", [
      "sections",
    ]),
    entities: list("Entities", "entity", "entities"),
    sortOrder: position,
  },
  Era: {
    name: short("Name"),
    secret,
    knownBy: KNOWN_BY,
    startDate: short("Start"),
    endDate: short("End"),
    color: short("Color"),
    description: long("Description"),
    sortOrder: position,
  },
  Plotline: {
    name: short("Name"),
    parentPlotline: ref("Parent plotline", "plotline"),
    description: long("Description"),
    thematicStatement: long("Thematic statement"),
    structureName: short("Structure"),
    sortOrder: position,
  },
  PlotStructure: {
    name: short("Name"),
    description: long("Description"),
    beats: list("Beats", "beat", "beats"),
    beatDetails: other("Beat details", "Changed a beat's details", ["beats"]),
  },
  PlotPoint: {
    title: short("Title"),
    label: short("Label"),
    guidance: long("Guidance"),
    targetPosition: other(
      "Usual place",
      "Changed where the beat usually falls",
    ),
    plotline: ref("Plotline", "plotline"),
    scene: ref("Scene", "scene"),
    timelineEvent: ref("Timeline event", "timeline event"),
    location: ref("Location", "location"),
    description: long("Description"),
    entities: list("Entities", "entity", "entities"),
    sequenceNumber: position,
  },
  Work: {
    title: short("Title"),
    status: short("Status", WORK_STATUS),
    chronologicalOrder: short("Chronological order"),
    releaseOrder: short("Release order"),
    format: short("Format", WORK_FORMAT),
    publishManuscript: { type: "boolean", label: "Publish manuscript" },
    synopsis: long("Synopsis"),
  },
  Chapter: {
    title: short("Title"),
    work: ref("Work", "work"),
    notes: long("Notes"),
    sequenceNumber: position,
  },
  Scene: {
    title: short("Title"),
    chapter: ref("Chapter", "chapter"),
    draftStatus: short("Draft status", DRAFT_STATUS),
    plotline: ref("Plotline", "plotline"),
    location: ref("Location", "location"),
    timelineEvent: ref("Timeline event", "timeline event"),
    characters: list("Characters", "character", "characters"),
    description: long("Description"),
    content: long("Manuscript"),
    styleNotes: long("Style notes"),
    wordCount: hidden,
    sequenceNumber: position,
  },
  ItemType: {
    name: short("Name"),
    icon: short("Icon"),
    color: short("Color"),
    description: long("Description"),
    fieldSchema: { type: "fieldSchema" },
    showSheetOnWiki: sheetOnWiki,
    actsAsCharacter,
    readyMade: hidden,
  },
  Tag: { name: short("Name"), color: short("Color") },
  Map: {
    name: short("Name"),
    location: ref("Shows", "location"),
    imageId: {
      type: "other",
      label: "Image",
      summary: "Changed the map image",
    },
    pins: list("Pins", "pin", "pins"),
    routes: list("Routes", "route", "routes"),
    routeShapes: {
      type: "other",
      label: "Route shape",
      summary: "Reshaped a route",
      hiddenWith: ["routes"],
    },
    regions: list("Regions", "region", "regions"),
    regionTimes: list("Region shapes", "region shape", "region shapes", [
      "regions",
    ]),
    regionShapes: other("Region shape", "Reshaped a region", [
      "regions",
      "regionTimes",
    ]),
    regionColors: other("Region color", "Changed a region's color", [
      "regions",
    ]),
    layers: list("Layers", "layer", "layers"),
    layerOrder: other("Layer order", "Reordered the layers", ["layers"]),
    contentLayers: other("Layer", "Moved something to another layer", [
      "layers",
      "pins",
      "routes",
      "regions",
    ]),
    // Copied from the image; the image change already reports them.
    width: hidden,
    height: hidden,
    imageUrl: hidden,
    gridSize: hidden,
  },
  Quest: {
    name: short("Name"),
    status: short("Status", QUEST_STATUS),
    shownToPlayers: {
      type: "boolean",
      label: "Shown to players",
      summaries: { on: "Showed it to players", off: "Hid it from players" },
    },
    knownBy: KNOWN_BY,
    giver: ref("Quest giver", "quest giver"),
    location: ref("Location", "location"),
    reward: short("Reward"),
    recommendedLevel: short("Recommended level"),
    chapter: ref("Part", "part"),
    summary: long("Summary"),
    notes: long("Notes"),
    cards: list("Cards", "card", "cards"),
    // A new, renamed, or deleted card changes its paths' text and every
    // digest too, so those are reported only while the cards are the same.
    paths: list("Paths", "path", "paths", ["cards"]),
    cardDescriptions: other(
      "Card description",
      "Changed a card's description",
      ["cards"],
    ),
    cardLinks: other("Card links", "Changed what a card links to", ["cards"]),
    cardLayout: other("Layout", "Moved cards", ["cards"]),
    pathOrder: other("Option order", "Reordered options", ["cards", "paths"]),
    // Moving two cards also moves the points between them.
    pathLines: other("Lines", "Bent a line", ["cards", "paths", "cardLayout"]),
    conditions: other("Conditions", "Changed conditions", ["cards", "paths"]),
  },
  Conversation: {
    name: short("Name"),
    notes: long("Notes"),
    lines: list("Lines", "line", "lines"),
    lineTexts: other("Line text", "Changed a line", ["lines"]),
    lineDirections: other("Directions", "Changed how a line is said", [
      "lines",
    ]),
    lineOrder: other("Line order", "Moved lines", ["lines"]),
    conditions: other("Conditions", "Changed conditions", ["lines"]),
  },
  StoryFact: {
    name: short("Name"),
    type: short("Type", FACT_TYPE),
    startValue: short("Starts as"),
    description: long("Description"),
    mergedExportKeys: other("Merged facts", "Merged another fact into it"),
    nameKey: hidden,
    formerNameKeys: hidden,
    saidNo: hidden,
    exportKey: hidden,
  },
  ScriptTrack: {
    name: short("Name"),
    marked: list("Marked texts", "marked text", "marked texts"),
    markedTexts: other("Marked texts", "Marked changed texts", ["marked"]),
    translations: list("Translations", "translation", "translations"),
    translatedTexts: other("Translations", "Changed translations", [
      "translations",
    ]),
    source: hidden,
    sourceId: hidden,
    language: hidden,
  },
  StyleGuide: {
    pov: short("Point of view", POV),
    tense: short("Tense", TENSE),
    voice: long("Voice"),
    tone: long("Tone"),
    pacing: long("Pacing"),
    dialogueRules: long("Dialogue rules"),
    proseStyle: long("Prose style"),
    vocabulary: long("Vocabulary"),
    customRules: long("Custom rules"),
  },
  EntityFieldSchema: {
    fieldSchema: { type: "fieldSchema" },
    showSheetOnWiki: sheetOnWiki,
  },
  Project: {
    name: short("Name"),
    visibility: short("Visibility", VISIBILITY),
    description: long("Description"),
    timelineMode: short("Timeline mode", TIMELINE_MODE),
    timelineStart: short("Timeline start"),
    timelineEnd: short("Timeline end"),
    timelineLabelPrefix: short("Date prefix"),
    timelineLabelSuffix: short("Date suffix"),
    timelineBeforeZeroPrefix: short("Date prefix before zero"),
    timelineBeforeZeroSuffix: short("Date suffix before zero"),
    timelineZeroSide: short("Side of zero for year 0", {
      before: "Before zero",
      after: "After zero",
    }),
    timelineCalendar: {
      type: "other",
      label: "Calendar",
      summary: ({ timelineDatesShortened: dates }) =>
        typeof dates === "number"
          ? `Changed the calendar; ${dates === 1 ? "1 date was" : `${dates} dates were`} changed to fit it`
          : "Changed the calendar",
    },
    timelineDatesShortened: hidden,
    playersNowEvent: ref("Players' present", "event"),
    playersNowDate: short("Players' present", undefined, ["playersNowEventId"]),
    playersNowValue: short("Players' present", undefined, [
      "playersNowEventId",
      "playersNowDate",
    ]),
    // Changes on its own only when the event was lost.
    playersNowSet: short(
      "Players' present",
      { true: "A deleted event", false: "None" },
      ["playersNowEventId", "playersNowDate", "playersNowValue"],
    ),
    creditKind: short("Credit", CREDIT_KIND),
    creditName: short("Credit name"),
    creditUrl: short("Credit link"),
  },
};

/** Never reported: identity, bookkeeping, and values derived from others. */
const ALWAYS_HIDDEN = new Set([
  "id",
  "slug",
  "type",
  "projectId",
  "entityId",
  "ownerId",
  "createdAt",
  "updatedAt",
  "graphLayout",
  "entityType",
]);

// ── Records ───────────────────────────────────────────────────────────────

const MODEL_NOUN: Record<string, string> = {
  Entity: "entity",
  Relationship: "relationship",
  LoreArticle: "lore article",
  LoreCategory: "lore category",
  TimelineEvent: "timeline event",
  Era: "era",
  Plotline: "plotline",
  PlotPoint: "plot point",
  PlotStructure: "plot structure",
  Work: "work",
  Scene: "scene",
  ItemType: "entity type",
  Tag: "tag",
  Map: "map",
  Quest: "quest",
  Conversation: "conversation",
  StoryFact: "story fact",
  TreeLayout: "tree",
  StyleGuide: "style guide",
  Project: "project",
  WorkOutline: "work",
  PlotlineOutline: "plotline",
  LoreCategoryOrder: "lore category order",
};

const ENTITY_NOUN: Record<string, string> = {
  CHARACTER: "character",
  LOCATION: "location",
  ORGANIZATION: "organization",
  ITEM: "item",
};

const ENTITY_TYPE_PLURAL: Record<string, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
  ITEM: "items",
};

function asView(value: unknown): View | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as View)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** A referenced record's name: a string, or `{ name }` in older entries. */
function nameIn(value: unknown): string | null {
  const view = asView(value);
  if (view) return text(view.name) ?? text(view.title);
  return text(value);
}

/** The ids that can find the format an entry's parts are named by. */
function formatKeys(entry: DescribableEntry): string[] {
  if (entry.targetModel === "WorkOutline") return [entry.targetId];
  const field =
    entry.targetModel === "Chapter"
      ? "workId"
      : entry.targetModel === "Scene"
        ? "chapterId"
        : null;
  if (!field) return [];
  return [asView(entry.afterData), asView(entry.beforeData)].flatMap(
    (view) => text(view?.[field]) ?? [],
  );
}

/**
 * The ids of the works and chapters whose formats the entries need (see
 * DescribeContext.formats).
 */
export function formatSources(entries: readonly DescribableEntry[]): {
  workIds: string[];
  chapterIds: string[];
} {
  const ids = (scenes: boolean) => [
    ...new Set(
      entries
        .filter((entry) => (entry.targetModel === "Scene") === scenes)
        .flatMap(formatKeys),
    ),
  ];
  return { workIds: ids(false), chapterIds: ids(true) };
}

function formatOf(
  entry: DescribableEntry,
  context: DescribeContext,
): WorkFormat {
  for (const id of formatKeys(entry)) {
    const format = context.formats.get(id);
    if (format) return format;
  }
  return "NOVEL";
}

function recordOf(
  model: string,
  view: View,
  format: WorkFormat,
): HistoryRecord {
  switch (model) {
    case "Entity":
      return {
        kind:
          view.type === "ITEM"
            ? (nameIn(view.itemType) ?? "item")
            : (ENTITY_NOUN[String(view.type)] ?? "entity"),
        name: text(view.name),
      };
    case "Relationship": {
      const from = nameIn(view.sourceEntity);
      const to = nameIn(view.targetEntity);
      const label = text(view.label);
      return {
        kind: "relationship",
        name: from && to && label ? `${from} ${label} ${to}` : label,
      };
    }
    case "Chapter":
      return { kind: partNouns(format).one, name: text(view.title) };
    case "Scene":
      return { kind: "scene", name: text(view.title) ?? "Untitled scene" };
    case "EntityFieldSchema":
      return {
        kind: `custom fields for ${ENTITY_TYPE_PLURAL[String(view.entityType)] ?? "entities"}`,
        name: null,
      };
    case "ScriptTrack": {
      const language = text(view.language);
      return {
        kind: language
          ? `${languageName(language)} translation`
          : "voice script",
        name: text(view.name),
      };
    }
    case "StyleGuide":
    case "LoreCategoryOrder":
      return { kind: MODEL_NOUN[model]!, name: null };
    default:
      return {
        kind: MODEL_NOUN[model] ?? humanize(model).toLowerCase(),
        name: text(view.name) ?? text(view.title) ?? text(view.label),
      };
  }
}

const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language" });

/** "Brazilian Portuguese" for "pt-BR". */
function languageName(code: string): string {
  return LANGUAGE_NAMES.of(code) ?? code;
}

function subjectOf(record: HistoryRecord): string {
  return record.name ? `${record.kind} ${record.name}` : `the ${record.kind}`;
}

// ── Entry ─────────────────────────────────────────────────────────────────

export function describeEntry(
  entry: DescribableEntry,
  context: DescribeContext,
): EntryDescription {
  const before = withDatesInWords(entry.targetModel, asView(entry.beforeData));
  const after = withDatesInWords(entry.targetModel, asView(entry.afterData));
  if (entry.targetModel === "BuiltInTypeAppearance") {
    return describeTypeColor(entry.operation, before, after);
  }
  if (entry.targetModel === "TreeLayout") {
    return describeTree(entry.operation, before, after);
  }
  const format = formatOf(entry, context);
  const record = recordOf(entry.targetModel, after ?? before ?? {}, format);
  const subject = subjectOf(record);

  switch (entry.operation) {
    case "CREATE":
      return { record, summary: `Created ${subject}`, changes: [] };
    case "DELETE":
      return { record, summary: `Deleted ${subject}`, changes: [] };
    case "UNDO": {
      if (!before) {
        return {
          record,
          summary: `Undid the deletion of ${subject}`,
          changes: [],
        };
      }
      if (!after) {
        return {
          record,
          summary: `Undid the creation of ${subject}`,
          changes: [],
        };
      }
      const found = diffViews(
        entry.targetModel,
        before,
        after,
        context,
        format,
      );
      return {
        record,
        summary: `Undid a change to ${subject}`,
        changes: found.map((f) => f.change),
      };
    }
    case "UPDATE": {
      const found =
        before && after
          ? diffViews(entry.targetModel, before, after, context, format)
          : [];
      return {
        record,
        summary: summarize(found) ?? `Updated ${subject}`,
        changes: found.map((f) => f.change),
      };
    }
  }
}

/** One sentence for several changes, or null when there are none. */
function summarize(found: Found[]): string | null {
  const main = found.filter((f) => !f.consequence);
  if (main.length === 0) return found[0]?.change.summary ?? null;
  if (main.length === 1) return main[0]!.change.summary;
  const table = main[0]!.table;
  if (table && main.every((f) => f.table?.field === table.field)) {
    return table.summary;
  }
  // A table's changes count as one change to the table.
  const labels = [
    ...new Set(main.map((f) => f.table?.label ?? f.change.label)),
  ];
  if (labels.length === 1 && labels[0] === "Gallery")
    return "Updated the gallery";
  if (labels.length > 4) {
    return `Changed ${labels.slice(0, 3).map(inSentence).join(", ")}, and ${labels.length - 3} other fields`;
  }
  return `Changed ${joinNames(labels.map(inSentence))}`;
}

// ── Trees ─────────────────────────────────────────────────────────────────

const TREE_DIRECTION: Record<string, string> = {
  down: "Top to bottom",
  up: "Bottom to top",
  across: "Left to right",
};

/**
 * A tree's layout. Its record is created with the first change to it, so its
 * creation reads as that change.
 */
function describeTree(
  operation: HistoryOperation,
  before: View | null,
  after: View | null,
): EntryDescription {
  const view = after ?? before ?? {};
  const type = nameIn(view.itemType);
  const link = nameIn(view.linkEntity);
  const record: HistoryRecord = {
    kind: "tree",
    name: type && link ? `${type}: ${link}` : type,
  };
  const subject = record.name ? `the ${record.name} tree` : "the tree";
  // Only restoring the world deletes a layout by itself. The tree is still
  // shown, and the app arranges it.
  if (operation === "DELETE") {
    return { record, summary: `Cleared the layout of ${subject}`, changes: [] };
  }
  const undone = operation === "UNDO";
  const directionOf = (of: View | null) =>
    TREE_DIRECTION[String(of?.direction)] ?? null;
  const arranged = (of: View | null) => of?.arranged === true;

  const changes: HistoryChange[] = [];
  const [from, to] = [directionOf(before), directionOf(after)];
  if (from !== to) {
    changes.push({
      kind: "value",
      field: "direction",
      label: "Direction",
      summary: `Changed the direction of ${subject}`,
      before: from,
      after: to,
    });
  }
  changes.push(...levelChanges(before, after, subject));
  // The first level line keeps the cards where the app had put them.
  const placedForLine = !arranged(before) && changes.length > 0;
  if (
    !placedForLine &&
    (before?.cardLayout ?? null) !== (after?.cardLayout ?? null)
  ) {
    if (arranged(before) || arranged(after)) {
      changes.push({
        kind: "other",
        field: "cardLayout",
        label: "Layout",
        summary: arranged(after)
          ? `Moved cards in ${subject}`
          : `Cleared the places of the cards in ${subject}`,
      });
    }
  }
  return {
    record,
    summary: undone
      ? `Undid a change to ${subject}`
      : (changes[0]?.summary ?? `Updated ${subject}`),
    changes,
  };
}

interface LevelLineView {
  text: string;
  forward: number;
}

/** What happened to a tree's level lines. */
function levelChanges(
  before: View | null,
  after: View | null,
  subject: string,
): HistoryChange[] {
  const linesOf = (view: View | null) =>
    new Map(
      Object.entries((view?.levels ?? {}) as Record<string, LevelLineView>),
    );
  const [then, now] = [linesOf(before), linesOf(after)];
  const inText = (text: string) => text.replace(/^Level /, "level ");
  const change = (
    id: string,
    summary: string,
    from: string | null,
    to: string | null,
  ): HistoryChange => ({
    kind: "value",
    field: `levels.${id}`,
    label: "Level line",
    summary: `${summary} ${subject}`,
    before: from,
    after: to,
  });
  const changes: HistoryChange[] = [];
  let moved = 0;
  for (const [id, line] of now) {
    const old = then.get(id);
    const text = inText(line.text);
    if (!old) {
      changes.push(change(id, `Added ${text} to`, null, line.text));
    } else if (old.text !== line.text) {
      changes.push(
        change(
          id,
          `Changed ${inText(old.text)} to ${text} in`,
          old.text,
          line.text,
        ),
      );
    } else if (old.forward !== line.forward) {
      moved++;
    }
  }
  for (const [id, line] of then) {
    if (now.has(id)) continue;
    changes.push(
      change(id, `Removed ${inText(line.text)} from`, line.text, null),
    );
  }
  if (moved > 0) {
    changes.push({
      kind: "other",
      field: "levels",
      label: "Level lines",
      summary: `Moved ${moved === 1 ? "a level line" : "level lines"} in ${subject}`,
    });
  }
  return changes;
}

// ── Built-in type colors ──────────────────────────────────────────────────

const BUILT_IN_TYPE_NAMES: Record<string, string> = {
  CHARACTER: "Characters",
  LOCATION: "Locations",
  ORGANIZATION: "Organizations",
};

/**
 * A built-in type's color entry. The record is created the first time a
 * color is chosen and keeps a null color once it is reset, so a missing
 * record and a null color both mean the default look.
 */
function describeTypeColor(
  operation: HistoryOperation,
  before: View | null,
  after: View | null,
): EntryDescription {
  const entityType = String((after ?? before)?.entityType ?? "");
  const typeName = BUILT_IN_TYPE_NAMES[entityType] ?? "built-in type";
  const record: HistoryRecord = { kind: "entity type color", name: typeName };
  const from = text(before?.color);
  const to = text(after?.color);
  const change: HistoryChange | null =
    from === to
      ? null
      : {
          kind: "value",
          field: "color",
          label: "Color",
          summary:
            to === null
              ? `Reset the ${typeName} color to the default`
              : `${from === null ? "Set" : "Changed"} the ${typeName} color to ${colorLabel(to)}`,
          before: from,
          after: to,
        };
  const changes = change ? [change] : [];
  if (operation === "UNDO") {
    return {
      record,
      summary: `Undid a change to the ${typeName} color`,
      changes,
    };
  }
  return {
    record,
    summary: change?.summary ?? `Updated the ${typeName} color`,
    changes,
  };
}

/** "red (#ef4444)": a hex color with the plain name of its hue. */
function colorLabel(hex: string): string {
  const name = hueName(hex);
  return name ? `${name} (${hex})` : hex;
}

/**
 * The everyday name of a six-digit hex color's hue, such as "red" or "teal",
 * or null for anything else. Approximate by design: the hex value is always
 * shown beside it.
 */
function hueName(hex: string): string | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return null;
  const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const chroma = max - min;
  const saturation =
    chroma === 0 ? 0 : chroma / (1 - Math.abs(2 * lightness - 1));
  if (saturation < 0.15 || chroma < 0.08) {
    if (lightness < 0.15) return "black";
    if (lightness > 0.9) return "white";
    return "gray";
  }
  let hue =
    max === r
      ? ((g - b) / chroma) % 6
      : max === g
        ? (b - r) / chroma + 2
        : (r - g) / chroma + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 335) return "red";
  if (hue < 40) return lightness < 0.35 ? "brown" : "orange";
  if (hue < 65) return "yellow";
  if (hue < 165) return "green";
  if (hue < 195) return "teal";
  if (hue < 250) return "blue";
  if (hue < 290) return "purple";
  return "pink";
}

// ── Diff ──────────────────────────────────────────────────────────────────

/** A model's field specs; a scene's chapter is called what its work calls one. */
function fieldsOf(
  model: string,
  format: WorkFormat,
): Record<string, FieldSpec> {
  const specs = FIELDS[model] ?? {};
  if (model !== "Scene") return specs;
  const { part } = WORK_FORMAT_RULES[format];
  return { ...specs, chapter: ref(part, partNouns(format).one) };
}

function diffViews(
  model: string,
  before: View,
  after: View,
  context: DescribeContext,
  format: WorkFormat,
): Found[] {
  const outline = diffOutline(model, before, after, format);
  if (outline) return outline;

  const specs = fieldsOf(model, format);
  const changed = (key: string) => !sameValue(before[key], after[key]);
  // A reference is stored as `<name>Id` beside the referenced record's name
  // under `<name>`; it is reported once, under `<name>`.
  const refNames = new Set<string>();
  const viewKeys: string[] = [];
  for (const key of [...Object.keys(after), ...Object.keys(before)]) {
    if (ALWAYS_HIDDEN.has(key)) continue;
    if (key.endsWith("Id") && key.length > 2) {
      refNames.add(key.slice(0, -2));
      viewKeys.push(key.slice(0, -2));
    } else {
      viewKeys.push(key);
    }
  }
  const keys = [...new Set([...Object.keys(specs), ...viewKeys])];

  const found: Found[] = [];
  const seen = new Set<string>();
  const add = (items: Found[]) => {
    for (const item of items) {
      const key = `${item.change.label}\n${item.change.summary}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push(item);
    }
  };

  for (const key of keys) {
    if (ALWAYS_HIDDEN.has(key)) continue;
    let spec = specs[key];
    if (!spec && refNames.has(key)) {
      spec = ref(humanize(key), humanize(key).toLowerCase());
    }
    if (!(key in before) && !(key in after) && spec?.type !== "ref") continue;
    if (spec?.type === "ref") {
      if (sameValue(before[`${key}Id`], after[`${key}Id`])) {
        // Entries written before references were stored by id.
        if (`${key}Id` in before || `${key}Id` in after || !changed(key)) {
          continue;
        }
      }
    } else if (!changed(key)) {
      continue;
    }
    if (
      spec &&
      "hiddenWith" in spec &&
      spec.hiddenWith?.some((other) => changed(other))
    ) {
      continue;
    }
    add(diffField(key, spec, before, after, context));
  }
  // A record's position changes as a side effect of other edits (a new date
  // moves an event), so it is only worth reporting on its own.
  const moves = found.filter((f) => f.change.label === POSITION_LABEL);
  return moves.length < found.length
    ? found.filter((f) => f.change.label !== POSITION_LABEL)
    : found;
}

function diffField(
  key: string,
  spec: FieldSpec | undefined,
  before: View,
  after: View,
  context: DescribeContext,
): Found[] {
  if (!spec) return diffUnknown(key, humanize(key), before[key], after[key]);
  if (key === "pronouns" && !context.usePronouns) {
    return [
      {
        change: {
          kind: "other",
          field: key,
          label: "Pronouns",
          summary: "Changed pronouns",
        },
      },
    ];
  }
  switch (spec.type) {
    case "hidden":
      return [];
    case "short": {
      const options =
        typeof spec.options === "function" ? spec.options(after) : spec.options;
      return diffUnknown(key, spec.label, before[key], after[key], options);
    }
    case "long":
      return [
        textChange(key, spec.label, display(before[key]), display(after[key])),
      ];
    case "boolean": {
      const found = valueChange(
        key,
        spec.label,
        display(before[key]),
        display(after[key]),
      );
      if (spec.summaries && typeof after[key] === "boolean") {
        found.change.summary = after[key]
          ? spec.summaries.on
          : spec.summaries.off;
      }
      return [found];
    }
    case "switch": {
      // Entries written before the setting existed have no value: it was on.
      const on = after[key] !== false;
      if (on === (before[key] !== false)) return [];
      return [
        {
          change: {
            kind: "value",
            field: key,
            label: spec.label,
            summary: on ? spec.on : spec.off,
            before: before[key] !== false ? "Shown" : "Hidden",
            after: on ? "Shown" : "Hidden",
          },
        },
      ];
    }
    case "ref": {
      const from = refName(before, key, spec.noun);
      const to = refName(after, key, spec.noun);
      // Two records that are both gone, or that share a name.
      if (from === to) {
        return [
          {
            change: {
              kind: "other",
              field: key,
              label: spec.label,
              summary: `Changed ${inSentence(spec.label)}`,
            },
          },
        ];
      }
      return [valueChange(key, spec.label, from, to)];
    }
    case "list":
      return [listChange(key, spec.label, spec.noun, before[key], after[key])];
    case "other":
      return [
        {
          change: {
            kind: "other",
            field: key,
            label: spec.label,
            summary:
              typeof spec.summary === "string"
                ? spec.summary
                : spec.summary(after),
          },
        },
      ];
    case "gallery":
      return diffGallery(before[key], after[key]);
    case "customFields":
      return diffCustomFields(key, before, after, context);
    case "infobox":
      return diffInfobox(before[key], after[key]);
    case "fieldSchema":
      return diffFieldSchema(before[key], after[key]);
  }
}

/** A field without a spec, shown as well as its values allow. */
function diffUnknown(
  key: string,
  label: string,
  before: unknown,
  after: unknown,
  options?: Options,
): Found[] {
  if (isStringList(before) || isStringList(after)) {
    return [listChange(key, label, null, before, after)];
  }
  const from = display(before, options);
  const to = display(after, options);
  if (from === undefined || to === undefined) {
    return [
      {
        change: {
          kind: "other",
          field: key,
          label,
          summary: `Changed ${inSentence(label)}`,
        },
      },
    ];
  }
  if (isLong(from) || isLong(to)) return [textChange(key, label, from, to)];
  return [valueChange(key, label, from, to)];
}

/**
 * A value as people read it: null when empty, undefined when it has no
 * readable form (an object without a name).
 */
function display(value: unknown, options?: Options): string | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") {
    return optionLabel(options, String(value)) ?? (value ? "Yes" : "No");
  }
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return optionLabel(options, value) ?? value;
  if (isStringList(value)) return value.length ? value.join(", ") : null;
  return nameIn(value) ?? undefined;
}

function refName(view: View, key: string, noun: string): string | null {
  const id = view[`${key}Id`];
  const name = nameIn(view[key]);
  if (name) return name;
  return typeof id === "string" && id ? `a deleted ${noun}` : null;
}

const LONG_TEXT = 80;

function isLong(value: string | null): boolean {
  return value !== null && (value.length > LONG_TEXT || value.includes("\n"));
}

function valueChange(
  field: string,
  label: string,
  before: string | null | undefined,
  after: string | null | undefined,
): Found {
  const from = before ?? null;
  const to = after ?? null;
  const summary =
    from === null
      ? `Set ${inSentence(label)} to ${to}`
      : to === null
        ? `Cleared ${inSentence(label)}`
        : `Changed ${inSentence(label)} from ${from} to ${to}`;
  return {
    change: { kind: "value", field, label, summary, before: from, after: to },
  };
}

function textChange(
  field: string,
  label: string,
  before: string | null | undefined,
  after: string | null | undefined,
): Found {
  const from = before ?? null;
  const to = after ?? null;
  const summary =
    from === null
      ? `Added ${inSentence(label)}`
      : to === null
        ? `Cleared ${inSentence(label)}`
        : `Edited ${inSentence(label)}`;
  return {
    change: { kind: "text", field, label, summary, before: from, after: to },
  };
}

function listChange(
  field: string,
  label: string,
  noun: [string, string] | null,
  before: unknown,
  after: unknown,
): Found {
  const from = isStringList(before) ? before : [];
  const to = isStringList(after) ? after : [];
  const added = without(to, from);
  const removed = without(from, to);
  const phrase = (verb: string, items: string[]) =>
    noun
      ? `${verb} ${items.length === 1 ? noun[0] : noun[1]} ${joinNames(items)}`
      : `${verb} ${joinNames(items)}`;

  let summary: string;
  if (added.length === 0 && removed.length === 0) {
    summary = `Reordered ${inSentence(label)}`;
  } else if (noun) {
    summary = [
      added.length ? phrase("Added", added) : null,
      removed.length
        ? phrase(added.length ? "removed" : "Removed", removed)
        : null,
    ]
      .filter(Boolean)
      .join(" and ");
  } else if (removed.length === 0) {
    summary = `${phrase("Added", added)} to ${inSentence(label)}`;
  } else if (added.length === 0) {
    summary = `${phrase("Removed", removed)} from ${inSentence(label)}`;
  } else {
    summary = `${phrase("Added", added)} to ${inSentence(label)} and ${phrase("removed", removed)}`;
  }
  return { change: { kind: "list", field, label, summary, added, removed } };
}

// ── Custom fields ─────────────────────────────────────────────────────────

/**
 * Which schema an entity's custom values follow: `customFields` (characters,
 * locations, organizations) the built-in type's, an item's `fields` its
 * custom type's.
 */
function schemaKeyOf(key: string, view: View): string | null {
  const owner = key === "fields" ? view.itemTypeId : view.type;
  return typeof owner === "string" ? owner : null;
}

/**
 * The entity and quest ids an Entity entry's entity_ref custom values point
 * at, so the caller can look up their names for the context.
 */
export function entityRefValues(
  entry: DescribableEntry,
  fieldSchemas: DescribeContext["fieldSchemas"],
): string[] {
  if (entry.targetModel !== "Entity") return [];
  const ids: string[] = [];
  for (const data of [entry.beforeData, entry.afterData]) {
    const view = asView(data);
    if (!view) continue;
    for (const key of ["customFields", "fields"]) {
      const values = asView(view[key]);
      const schema = fieldSchemas.get(schemaKeyOf(key, view) ?? "");
      if (!values || !schema) continue;
      for (const field of schema) {
        const value = values[field.key];
        if (field.type === "entity_ref" && typeof value === "string" && value) {
          ids.push(value);
        }
        if (field.type !== "table" || !isTableRows(value)) continue;
        for (const column of field.columns ?? []) {
          if (column.type !== "entity_ref") continue;
          for (const row of value) {
            const cell = row.cells[column.key];
            if (typeof cell === "string" && cell) ids.push(cell);
          }
        }
      }
    }
  }
  return ids;
}

/** How a link to a record that is gone reads, by what the field refers to. */
function deletedLink(target: string | undefined): string {
  return target === QUEST_REF_TARGET ? "a deleted quest" : "a deleted entity";
}

function diffCustomFields(
  key: string,
  before: View,
  after: View,
  context: DescribeContext,
): Found[] {
  const from = asView(before[key]) ?? {};
  const to = asView(after[key]) ?? {};
  const schema =
    context.fieldSchemas.get(
      schemaKeyOf(key, after) ?? schemaKeyOf(key, before) ?? "",
    ) ?? [];
  const byKey = new Map(schema.map((f) => [f.key, f]));
  const fieldKeys = [
    ...new Set([
      ...schema.map((f) => f.key),
      ...Object.keys(to),
      ...Object.keys(from),
    ]),
  ];

  const found: Found[] = [];
  for (const fieldKey of fieldKeys) {
    if (sameValue(from[fieldKey], to[fieldKey])) continue;
    const field = byKey.get(fieldKey);
    const id = `customFields.${fieldKey}`;
    const label = field?.label ?? humanize(fieldKey);
    const linked = (value: unknown) =>
      typeof value === "string" && value
        ? (context.entityNames.get(value) ?? deletedLink(field?.entityTypeId))
        : null;
    switch (field?.type) {
      case "entity_ref":
        found.push(
          valueChange(id, label, linked(from[fieldKey]), linked(to[fieldKey])),
        );
        break;
      case "table":
        found.push(
          ...diffTable(id, field, from[fieldKey], to[fieldKey], context),
        );
        break;
      case "textarea":
        found.push(
          textChange(id, label, display(from[fieldKey]), display(to[fieldKey])),
        );
        break;
      default: {
        // Single values and pools read as the sheet shows them (thousands
        // separators, formats, units, "31 / 45"); lists and unreadable
        // values are left to diffUnknown.
        const shown = (value: unknown) =>
          field &&
          (typeof value === "number" ||
            typeof value === "string" ||
            typeof value === "boolean" ||
            (field.type === "pool" && value !== null && value !== undefined))
            ? formatFieldValue(field, value) || null
            : value;
        found.push(
          ...diffUnknown(id, label, shown(from[fieldKey]), shown(to[fieldKey])),
        );
      }
    }
  }
  return found;
}

/**
 * A table's changes as the sheet reads them: rows added and removed by name
 * ("Hardpoints: added Nose (Mass driver S3)"), each changed cell
 * ("Weapons › Bolt rifle: Range 24″ → 30″"), and rows moved. Rows are
 * matched by id, so an edited row is never read as removed and added.
 */
function diffTable(
  id: string,
  field: FieldDefinition,
  before: unknown,
  after: unknown,
  context: DescribeContext,
): Found[] {
  const from: TableRow[] = isTableRows(before) ? before : [];
  const to: TableRow[] = isTableRows(after) ? after : [];
  const columns = field.columns ?? [];
  const cellText = (key: string, value: unknown): string | null => {
    if (value === null || value === undefined || value === "") return null;
    const column = columns.find((c) => c.key === key);
    if (column?.type === "entity_ref") {
      return typeof value === "string"
        ? (context.entityNames.get(value) ?? deletedLink(column.entityTypeId))
        : null;
    }
    if (column) return formatFieldValue(column, value) || null;
    return display(value) ?? JSON.stringify(value);
  };
  /** A row's name: its first text cell, else its first filled cell. */
  const title = (row: TableRow, index: number): string => {
    const named =
      columns.find(
        (c) => c.type === "text" && cellText(c.key, row.cells[c.key]),
      ) ??
      columns.find(
        (c) => c.type !== "calculated" && cellText(c.key, row.cells[c.key]),
      );
    return named
      ? cellText(named.key, row.cells[named.key])!
      : `row ${index + 1}`;
  };
  /** An added row reads with the record it links to: "Nose (Mass driver S3)". */
  const withLink = (row: TableRow, index: number): string => {
    const name = title(row, index);
    const link = columns.find(
      (c) =>
        c.type === "entity_ref" &&
        cellText(c.key, row.cells[c.key]) !== null &&
        cellText(c.key, row.cells[c.key]) !== name,
    );
    return link ? `${name} (${cellText(link.key, row.cells[link.key])})` : name;
  };

  const fromIds = new Set(from.map((row) => row.id));
  const toIds = new Set(to.map((row) => row.id));
  const added = to.flatMap((row, i) =>
    fromIds.has(row.id) ? [] : [withLink(row, i)],
  );
  const removed = from.flatMap((row, i) =>
    toIds.has(row.id) ? [] : [title(row, i)],
  );
  const found: Found[] = [];
  if (added.length || removed.length) {
    const summary = [
      added.length ? `added ${joinNames(added)}` : null,
      removed.length ? `removed ${joinNames(removed)}` : null,
    ]
      .filter(Boolean)
      .join(" and ");
    found.push({
      change: {
        kind: "list",
        field: id,
        label: field.label,
        summary: `${field.label}: ${summary}`,
        added,
        removed,
      },
    });
  }

  // The rows whose cells changed, by name, with the labels of those cells.
  const edited = new Map<string, string[]>();
  to.forEach((row, index) => {
    const old = from.find((r) => r.id === row.id);
    if (!old) return;
    const name = title(row, index);
    const keys = [
      ...new Set([
        ...columns.map((c) => c.key),
        ...Object.keys(old.cells),
        ...Object.keys(row.cells),
      ]),
    ];
    for (const key of keys) {
      if (sameValue(old.cells[key], row.cells[key])) continue;
      const label = columns.find((c) => c.key === key)?.label ?? humanize(key);
      const was = cellText(key, old.cells[key]);
      const now = cellText(key, row.cells[key]);
      const subject = `${field.label} › ${name}`;
      edited.set(name, [...(edited.get(name) ?? []), label]);
      found.push({
        change: {
          kind: "value",
          field: `${id}.${row.id}.${key}`,
          label: `${subject} › ${label}`,
          summary:
            was === null
              ? `${subject}: ${label} set to ${now}`
              : now === null
                ? `${subject}: ${label} cleared`
                : `${subject}: ${label} ${was} → ${now}`,
          before: was,
          after: now,
        },
      });
    }
  });

  const keptBefore = from.filter((row) => toIds.has(row.id));
  const keptAfter = to.filter((row) => fromIds.has(row.id));
  let moves: string | null = null;
  if (keptBefore.some((row, i) => row.id !== keptAfter[i]?.id)) {
    moves = describeMoves(
      keptBefore.map((row) => row.id),
      keptAfter.map((row) => ({
        id: row.id,
        name: title(row, to.indexOf(row)),
      })),
    );
    found.push({
      change: {
        kind: "order",
        field: id,
        label: field.label,
        summary: `${field.label}: ${moves}`,
        before: keptBefore.map((row) => title(row, from.indexOf(row))),
        after: keptAfter.map((row) => title(row, to.indexOf(row))),
      },
    });
  }
  if (found.length > 1) {
    const parts = [
      added.length ? `added ${joinNames(added)}` : null,
      removed.length ? `removed ${joinNames(removed)}` : null,
      edited.size === 1
        ? [...edited].map(
            ([name, labels]) => `changed ${name} › ${joinNames(labels)}`,
          )[0]!
        : edited.size > 1
          ? `changed ${joinNames([...edited.keys()])}`
          : null,
      moves,
    ].filter((part): part is string => part !== null);
    const table = {
      field: id,
      label: field.label,
      summary: `${field.label}: ${joinNames(parts)}`,
    };
    for (const item of found) item.table = table;
  }
  if (!found.length) {
    found.push({
      change: {
        kind: "other",
        field: id,
        label: field.label,
        summary: `Changed ${inSentence(field.label)}`,
      },
    });
  }
  return found;
}

/**
 * Which rows of a table moved, as the fewest moves that give the new order:
 * "moved Volley to first", "moved Slash after Volley". The rows that keep
 * their relative order (the longest such run) stay put, and every other row
 * is named with its new place. More than two moves read as "reordered rows".
 */
function describeMoves(
  beforeIds: string[],
  after: { id: string; name: string }[],
): string {
  const positions = after.map((row) => beforeIds.indexOf(row.id));
  const stay = longestIncreasingRun(positions);
  const moved = after.flatMap((row, index) => {
    if (stay.has(index)) return [];
    const place =
      index === 0
        ? "to first"
        : index === after.length - 1
          ? "to last"
          : `after ${after[index - 1]!.name}`;
    return [`${row.name} ${place}`];
  });
  return moved.length > 0 && moved.length <= 2
    ? `moved ${joinNames(moved)}`
    : "reordered rows";
}

/** The indexes of one longest strictly increasing run in a list of numbers. */
function longestIncreasingRun(values: number[]): Set<number> {
  // tails[k] is the index ending the best run of length k + 1 found so far.
  const tails: number[] = [];
  const previous: number[] = [];
  values.forEach((value, index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (values[tails[mid]!]! < value) low = mid + 1;
      else high = mid;
    }
    previous[index] = low > 0 ? tails[low - 1]! : -1;
    tails[low] = index;
  });
  const run = new Set<number>();
  for (
    let index = tails.length ? tails[tails.length - 1]! : -1;
    index >= 0;
    index = previous[index]!
  ) {
    run.add(index);
  }
  return run;
}

// ── Infobox ───────────────────────────────────────────────────────────────

interface Fact {
  label: string;
  value: string;
}

function factsOf(value: unknown): Fact[] | null {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const facts: Fact[] = [];
  for (const item of value) {
    const row = asView(item);
    if (!row || typeof row.label !== "string") return null;
    facts.push({ label: row.label, value: String(row.value ?? "") });
  }
  return facts;
}

function diffInfobox(before: unknown, after: unknown): Found[] {
  const from = factsOf(before);
  const to = factsOf(after);
  const label = "Infobox";
  if (!from || !to) {
    return [
      {
        change: {
          kind: "other",
          field: "infobox",
          label,
          summary: "Changed the infobox",
        },
      },
    ];
  }
  const fromBy = new Map(from.map((f) => [f.label, f.value]));
  const toBy = new Map(to.map((f) => [f.label, f.value]));
  const found: Found[] = [];
  for (const fact of to) {
    const field = `infobox.${fact.label}`;
    const old = fromBy.get(fact.label);
    const value = fact.value || null;
    if (old === undefined) {
      found.push({
        change: {
          kind: "value",
          field,
          label,
          summary: `Added ${fact.label} to the infobox`,
          before: null,
          after: value,
        },
      });
    } else if (old !== fact.value) {
      const oldValue = old || null;
      found.push({
        change:
          isLong(oldValue) || isLong(value)
            ? {
                kind: "text",
                field,
                label,
                summary: `Edited ${fact.label} in the infobox`,
                before: oldValue,
                after: value,
              }
            : {
                kind: "value",
                field,
                label,
                summary: `Changed ${fact.label} in the infobox from ${oldValue ?? "empty"} to ${value ?? "empty"}`,
                before: oldValue,
                after: value,
              },
      });
    }
  }
  for (const fact of from) {
    if (toBy.has(fact.label)) continue;
    found.push({
      change: {
        kind: "value",
        field: `infobox.${fact.label}`,
        label,
        summary: `Removed ${fact.label} from the infobox`,
        before: fact.value || null,
        after: null,
      },
    });
  }
  const kept = (facts: Fact[], other: Map<string, string>) =>
    facts.map((f) => f.label).filter((l) => other.has(l));
  const fromOrder = kept(from, toBy);
  const toOrder = kept(to, fromBy);
  if (fromOrder.join("\n") !== toOrder.join("\n")) {
    found.push({
      change: {
        kind: "order",
        field: "infobox",
        label,
        summary: "Reordered the infobox",
        before: from.map((f) => f.label),
        after: to.map((f) => f.label),
      },
    });
  }
  return found;
}

// ── Field schemas ─────────────────────────────────────────────────────────

function definitionsOf(value: unknown): FieldDefinition[] | null {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const fields: FieldDefinition[] = [];
  for (const item of value) {
    const row = asView(item);
    if (!row || typeof row.key !== "string" || typeof row.label !== "string") {
      return null;
    }
    fields.push(row as unknown as FieldDefinition);
  }
  return fields;
}

function diffFieldSchema(before: unknown, after: unknown): Found[] {
  const from = definitionsOf(before);
  const to = definitionsOf(after);
  const label = "Fields";
  if (!from || !to) {
    return [
      {
        change: {
          kind: "other",
          field: "fieldSchema",
          label,
          summary: "Changed the fields",
        },
      },
    ];
  }
  const fromBy = new Map(from.map((f) => [f.key, f]));
  const toBy = new Map(to.map((f) => [f.key, f]));
  const found: Found[] = [];
  for (const field of to) {
    const old = fromBy.get(field.key);
    const id = `fieldSchema.${field.key}`;
    if (!old) {
      found.push({
        change: {
          kind: "other",
          field: id,
          label,
          summary: `Added field ${field.label}`,
        },
      });
      continue;
    }
    if (old.label !== field.label) {
      found.push({
        change: {
          kind: "value",
          field: id,
          label,
          summary: `Renamed field ${old.label} to ${field.label}`,
          before: old.label,
          after: field.label,
        },
      });
    }
    if (!sameValue({ ...old, label: "" }, { ...field, label: "" })) {
      found.push({
        change: {
          kind: "other",
          field: id,
          label,
          summary: `Changed field ${field.label}`,
        },
      });
    }
  }
  for (const field of from) {
    if (toBy.has(field.key)) continue;
    found.push({
      change: {
        kind: "other",
        field: `fieldSchema.${field.key}`,
        label,
        summary: `Removed field ${field.label}`,
      },
    });
  }
  const fromOrder = from.filter((f) => toBy.has(f.key)).map((f) => f.key);
  const toOrder = to.filter((f) => fromBy.has(f.key)).map((f) => f.key);
  if (fromOrder.join("\n") !== toOrder.join("\n")) {
    found.push({
      change: {
        kind: "order",
        field: "fieldSchema",
        label,
        summary: "Reordered fields",
        before: from.map((f) => f.label),
        after: to.map((f) => f.label),
      },
    });
  }
  return found;
}

// ── Gallery ───────────────────────────────────────────────────────────────

interface GalleryItem {
  label: string | null;
  caption: string | null;
  isProfile: boolean;
  /** "x%, y%", or null for a centered image. */
  crop: string | null;
}

const PROFILE_SUFFIX = " (profile)";
const CROP_SUFFIX = / \(crop (\d+(?:\.\d+)?%, \d+(?:\.\d+)?%)\)$/;

/**
 * Parses the gallery's history view, e.g. `2. Clone Wars: At the front
 * (crop 50%, 20%) (profile)` (see galleryEntryView). A label that itself
 * contains ": " is read as label and caption; that only affects wording.
 */
function galleryOf(value: unknown): GalleryItem[] | null {
  if (value === null || value === undefined) return [];
  if (!isStringList(value)) return null;
  const items: GalleryItem[] = [];
  for (const entry of value) {
    const match = /^\d+\. ([\s\S]*)$/.exec(entry);
    if (!match) return null;
    let rest = match[1]!;
    const isProfile = rest.endsWith(PROFILE_SUFFIX);
    if (isProfile) rest = rest.slice(0, -PROFILE_SUFFIX.length);
    const crop = CROP_SUFFIX.exec(rest);
    if (crop) rest = rest.slice(0, crop.index);
    const split = rest.indexOf(": ");
    const label = split === -1 ? rest : rest.slice(0, split);
    const caption = split === -1 ? null : rest.slice(split + 2);
    items.push({
      label: label === "Untitled image" ? null : label,
      caption: caption || null,
      isProfile,
      crop: crop ? crop[1]! : null,
    });
  }
  return items;
}

const itemKey = (item: GalleryItem) =>
  `${item.label ?? ""}\n${item.caption ?? ""}`;

/**
 * Which image before the change is which image after it. Galleries are
 * stored by position without ids, so: a change that keeps the count either
 * reorders the same images or edits them in place; one that changes the
 * count adds or removes images, and the rest keep their relative order.
 */
function matchGallery(
  before: GalleryItem[],
  after: GalleryItem[],
): Array<[number, number]> {
  if (before.length === after.length) {
    const sorted = (items: GalleryItem[]) =>
      items.map(itemKey).sort().join("\n\n");
    if (sorted(before) !== sorted(after)) return before.map((_, i) => [i, i]);
    const used = new Set<number>();
    return before.map((item, i) => {
      const j = after.findIndex(
        (other, k) => !used.has(k) && itemKey(other) === itemKey(item),
      );
      used.add(j);
      return [i, j];
    });
  }
  // Longest common subsequence of the images' labels and captions.
  const n = before.length;
  const m = after.length;
  const table = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] =
        itemKey(before[i]!) === itemKey(after[j]!)
          ? table[i + 1]![j + 1]! + 1
          : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const pairs: Array<[number, number]> = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (itemKey(before[i]!) === itemKey(after[j]!)) pairs.push([i++, j++]);
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

function imageName(item: GalleryItem): string {
  return item.label ? `image '${item.label}'` : "an untitled image";
}

function diffGallery(beforeValue: unknown, afterValue: unknown): Found[] {
  const label = "Gallery";
  const field = "images";
  const before = galleryOf(beforeValue);
  const after = galleryOf(afterValue);
  if (!before || !after) {
    return [
      {
        change: { kind: "other", field, label, summary: "Updated the gallery" },
      },
    ];
  }
  const other = (summary: string): HistoryChange => ({
    kind: "other",
    field,
    label,
    summary,
  });
  const pairs = matchGallery(before, after);
  const pairedBefore = new Set(pairs.map(([i]) => i));
  const pairedAfter = new Set(pairs.map(([, j]) => j));

  const found: Found[] = [];
  before.forEach((item, i) => {
    if (!pairedBefore.has(i)) {
      found.push({
        change: other(`Removed ${imageName(item)} from the gallery`),
      });
    }
  });
  after.forEach((item, j) => {
    if (!pairedAfter.has(j)) {
      found.push({ change: other(`Added ${imageName(item)} to the gallery`) });
    }
  });
  const addedOrRemoved = found.length > 0;

  for (const [i, j] of pairs) {
    const old = before[i]!;
    const now = after[j]!;
    if (old.label !== now.label) {
      found.push({
        change: {
          kind: "value",
          field,
          label,
          summary:
            old.label === null
              ? `Labeled an untitled image '${now.label}'`
              : now.label === null
                ? `Removed the label from image '${old.label}'`
                : `Renamed image '${old.label}' to '${now.label}'`,
          before: old.label,
          after: now.label,
        },
      });
    }
    if (old.caption !== now.caption) {
      found.push({
        change: {
          kind: "text",
          field,
          label,
          summary:
            old.caption === null
              ? `Added a caption to ${imageName(now)}`
              : now.caption === null
                ? `Removed the caption from ${imageName(now)}`
                : `Changed the caption of ${imageName(now)}`,
          before: old.caption,
          after: now.caption,
        },
      });
    }
    if (old.crop !== now.crop) {
      found.push({
        change: other(
          now.crop === null
            ? `Centered ${imageName(now)}`
            : `Repositioned ${imageName(now)} in its frame`,
        ),
      });
    }
  }

  const profileBefore = before.findIndex((item) => item.isProfile);
  const profileAfter = after.findIndex((item) => item.isProfile);
  const stillProfile = pairs.some(
    ([i, j]) => i === profileBefore && j === profileAfter,
  );
  if (profileAfter !== -1 && !stillProfile) {
    const item = after[profileAfter]!;
    found.push({
      change: other(
        `Set ${item.label ? `'${item.label}'` : "an untitled image"} as the profile image`,
      ),
      consequence: addedOrRemoved,
    });
  } else if (profileAfter === -1 && profileBefore !== -1 && after.length > 0) {
    found.push({
      change: other("Cleared the profile image"),
      consequence: addedOrRemoved,
    });
  }

  const order = pairs.map(([, j]) => j);
  if (order.some((j, k) => k > 0 && j < order[k - 1]!)) {
    found.push({
      change: {
        kind: "order",
        field,
        label,
        summary: "Reordered the gallery",
        before: before.map((item) => item.label ?? "Untitled image"),
        after: after.map((item) => item.label ?? "Untitled image"),
      },
    });
  }
  return found;
}

// ── Outlines ──────────────────────────────────────────────────────────────

/** Chapter titles of a work outline entry, without their scenes. */
function chapterTitles(chapters: string[]): string[] {
  return chapters.map((c) => c.replace(/ \([^()]*\)$/, ""));
}

function diffOutline(
  model: string,
  before: View,
  after: View,
  format: WorkFormat,
): Found[] | null {
  const orderChange = (
    field: string,
    label: string,
    summary: string,
  ): Found[] => {
    const from = isStringList(before[field]) ? before[field] : [];
    const to = isStringList(after[field]) ? after[field] : [];
    if (sameValue(from, to)) return [];
    return [
      {
        change: {
          kind: "order",
          field,
          label,
          summary,
          before: from,
          after: to,
        },
      },
    ];
  };
  switch (model) {
    case "LoreCategoryOrder":
      return orderChange(
        "categories",
        "Lore categories",
        "Reordered lore categories",
      );
    case "PlotlineOutline": {
      const name = text(after.name) ?? text(before.name);
      return orderChange(
        "plotPoints",
        "Plot points",
        name ? `Reordered the plot points of ${name}` : "Reordered plot points",
      );
    }
    case "WorkOutline": {
      const from = isStringList(before.chapters) ? before.chapters : [];
      const to = isStringList(after.chapters) ? after.chapters : [];
      const chaptersMoved = !sameValue(chapterTitles(from), chapterTitles(to));
      const sorted = (items: string[]) => [...items].sort();
      const scenesMoved =
        !chaptersMoved || !sameValue(sorted(from), sorted(to));
      const parts = partNouns(format).many;
      const what =
        chaptersMoved && scenesMoved
          ? `${parts} and scenes`
          : chaptersMoved
            ? parts
            : "scenes";
      const title = text(after.title) ?? text(before.title);
      return orderChange(
        "chapters",
        WORK_FORMAT_RULES[format].parts,
        title ? `Reordered the ${what} of ${title}` : `Reordered ${what}`,
      );
    }
    default:
      return null;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

/** Items of `list` not in `other`, counting repeats. */
function without(list: string[], other: string[]): string[] {
  const remaining = [...other];
  return list.filter((item) => {
    const index = remaining.indexOf(item);
    if (index === -1) return true;
    remaining.splice(index, 1);
    return false;
  });
}

/** Structural equality of JSON values; key order does not matter. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((a === null || a === undefined) && (b === null || b === undefined))
    return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => sameValue(item, b[i]))
    );
  }
  const x = asView(a);
  const y = asView(b);
  if (!x || !y) return false;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  return [...keys].every((k) => sameValue(x[k], y[k]));
}

/** "A", "A and B", "A, B, and C"; long lists end with "and N more". */
function joinNames(items: string[]): string {
  const shown =
    items.length > 4
      ? [...items.slice(0, 3), `${items.length - 3} more`]
      : items;
  if (shown.length <= 1) return shown.join("");
  if (shown.length === 2) return `${shown[0]} and ${shown[1]}`;
  return `${shown.slice(0, -1).join(", ")}, and ${shown[shown.length - 1]}`;
}

/** "voiceNotes" and "shield_strength" as "Voice notes" and "Shield strength". */
/**
 * A field label as it reads inside a sentence: "Set experience points to
 * 6,500 XP", like the rest of the sentence. A label that starts with an
 * acronym, such as "XP total" or "AC", keeps its capitals.
 */
function inSentence(label: string): string {
  return /^\p{Lu}\p{Lu}/u.test(label)
    ? label
    : label.charAt(0).toLowerCase() + label.slice(1);
}

function humanize(key: string): string {
  const words = key
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
