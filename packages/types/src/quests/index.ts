import type {
  StoryCondition,
  StoryConditionInput,
  StoryFactPlace,
  StoryOutcome,
  StoryOutcomeInput,
} from "./story-facts";

export type QuestStatus =
  "PLANNED" | "ACTIVE" | "COMPLETED" | "FAILED" | "ABANDONED";

export type QuestNodeKind = "STEP" | "CHOICE" | "CONVERSATION" | "ENDING";

export type ConversationLineKind =
  "LINE" | "REPLY" | "ENDING" | "JUMP" | "CHECK" | "SECTION";

/** Which way a CHECK went. */
export type CheckOutcome = "PASS" | "FAIL";

/** Limits the API enforces and the editors respect. */
export const QUEST_LIMITS = {
  nodes: 300,
  paths: 1000,
  /** Points that one path's line passes through. */
  points: 50,
  lines: 1000,
  /** Conditions, or outcomes, of one card, path, or line. */
  phrases: 20,
  phraseLength: 200,
} as const;

export * from "./story-facts";

/**
 * Ids of cards, paths, and lines come from the client, so an editor can
 * connect a card before its save returns.
 */
export const CLIENT_ID_PATTERN = /^[a-z0-9]{20,32}$/;

/** A record a quest or conversation links to. */
export interface QuestEntityRef {
  id: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  imageCrop: import("../images").ImageCrop | null;
}

/** A quest as its players see it. Nothing else about it reaches them. */
export interface PlayerQuest {
  id: string;
  name: string;
  slug: string;
  summary: string | null;
  status: QuestStatus;
  /** Null when there is none, or when the reader can't see them. */
  giver: QuestEntityRef | null;
  reward: string | null;
}

export interface QuestSummary extends PlayerQuest {
  location: QuestEntityRef | null;
  recommendedLevel: string | null;
  shownToPlayers: boolean;
  /** The part of a work it belongs to, such as a mission. */
  part: {
    chapterId: string;
    title: string;
    workTitle: string;
    workSlug: string;
  } | null;
  /** Cards other than endings. */
  stepCount: number;
  endingCount: number;
  updatedAt: string;
}

export interface QuestNode {
  id: string;
  kind: QuestNodeKind;
  /** The conversation's name for a CONVERSATION. */
  title: string;
  description: string | null;
  x: number;
  y: number;
  location: QuestEntityRef | null;
  characters: QuestEntityRef[];
  timelineEvent: { id: string; name: string } | null;
  /** Set on CONVERSATION cards only. */
  conversation: {
    id: string;
    name: string;
    slug: string;
    /** Who speaks in it, in order of first line. */
    speakers: QuestEntityRef[];
    /**
     * Whether an outcome can be added from the card (see QuestOutcomeInput).
     * It can while the conversation is empty or has only outcomes added so;
     * otherwise where an ending belongs is for the author to choose.
     */
    takesOutcomes: boolean;
    /** The first line that nothing follows yet, where an ending can go. */
    openLineId: string | null;
  } | null;
  /** What changes once the party gets here. */
  outcomes: StoryOutcome[];
  /** The outcomes in words, for clients from before story facts. */
  makesTrue?: string[];
}

/** A place on the flowchart, in whole pixels at 100% zoom. */
export interface QuestPoint {
  x: number;
  y: number;
}

export interface QuestPath {
  /**
   * Null for an ending of a conversation that has never been connected.
   * Connecting it saves a path with a new id.
   */
  id: string | null;
  fromNodeId: string;
  /** Null while it leads nowhere yet. */
  toNodeId: string | null;
  /** An option's text, or the ending's name. Empty for a step. */
  label: string;
  /** Read from the ending's line for a CONVERSATION card. */
  conditions: StoryCondition[];
  outcomes: StoryOutcome[];
  /** Conditions and outcomes in words, for clients from before story facts. */
  onlyIf?: string[];
  makesTrue?: string[];
  sortOrder: number;
  endingLineId: string | null;
  /** What its line on the flowchart passes through, from its start. */
  points: QuestPoint[];
}

export interface Quest extends QuestSummary {
  /** For authors only. */
  notes: string | null;
  nodes: QuestNode[];
  /** By card, then in the order the card shows them. */
  paths: QuestPath[];
}

export interface CreateQuestRequest {
  name: string;
  summary?: string | null;
  notes?: string | null;
  status?: QuestStatus;
  giverId?: string | null;
  locationId?: string | null;
  reward?: string | null;
  recommendedLevel?: string | null;
  chapterId?: string | null;
  shownToPlayers?: boolean;
}

export type UpdateQuestRequest = Partial<CreateQuestRequest>;

export interface QuestNodeInput {
  id: string;
  /** Required for a new card; an existing card's kind can't change. */
  kind?: QuestNodeKind;
  title?: string;
  description?: string | null;
  x?: number;
  y?: number;
  locationId?: string | null;
  timelineEventId?: string | null;
  conversationId?: string | null;
  /** Replaces the whole list. */
  characterIds?: string[];
  /**
   * Replaces the whole list. Clients from before story facts send makesTrue,
   * the outcomes in words, and never both. Words that name no fact make a new
   * yes/no fact.
   */
  outcomes?: StoryOutcomeInput[];
  makesTrue?: string[];
}

export interface QuestPathInput {
  id: string;
  /** Required for a new path; an existing path's start can't change. */
  fromNodeId?: string;
  toNodeId?: string | null;
  label?: string;
  /** Replace the whole lists, in either form (see QuestNodeInput). */
  conditions?: StoryConditionInput[];
  outcomes?: StoryOutcomeInput[];
  onlyIf?: string[];
  makesTrue?: string[];
  sortOrder?: number;
  /** Replaces all the points. A path that leads nowhere has none. */
  points?: QuestPoint[];
  /**
   * The ending a new path from a CONVERSATION card continues. Without one, the
   * path is where the conversation leads when it ends any other way.
   */
  endingLineId?: string | null;
}

/**
 * A new way for the conversation of a CONVERSATION card to end: a reply with
 * the name under the conversation's first line, and an ENDING with the name
 * after it. An empty conversation first gets a line without text.
 */
export interface QuestOutcomeInput {
  /** The id of the new ENDING line, which a path can continue. */
  id: string;
  /** The card, which the quest already has. */
  nodeId: string;
  name: string;
  /** The id of the new REPLY. */
  replyId: string;
  /** The id of the first line, used only when the conversation is empty. */
  firstLineId: string;
}

/**
 * Changes to a flowchart, saved together and undone together. A card or path
 * whose id is new is created; otherwise only the fields sent are changed.
 * Deleting a card deletes the paths that leave it, and paths that led to it
 * lead nowhere.
 */
export interface QuestFlowChange {
  /** Added to their conversations before the paths change. */
  newOutcomes?: QuestOutcomeInput[];
  nodes?: QuestNodeInput[];
  paths?: QuestPathInput[];
  deleteNodeIds?: string[];
  deletePathIds?: string[];
}

export interface ConversationSummary {
  id: string;
  name: string;
  slug: string;
  speakers: QuestEntityRef[];
  lineCount: number;
  quests: { id: string; name: string; slug: string }[];
  updatedAt: string;
}

export interface ConversationLine {
  id: string;
  parentId: string | null;
  sortOrder: number;
  kind: ConversationLineKind;
  /**
   * What is said, the name of an ENDING or a SECTION, or what a CHECK tests,
   * such as "Charisma". Empty for a JUMP.
   */
  text: string;
  /** Who says a LINE; null for a narrator and for every other kind. */
  speaker: QuestEntityRef | null;
  /** How it's said, such as "lowering his voice". */
  direction: string | null;
  conditions: StoryCondition[];
  outcomes: StoryOutcome[];
  /** Conditions and outcomes in words, for clients from before story facts. */
  onlyIf?: string[];
  makesTrue?: string[];
  /** The LINE or SECTION a JUMP continues at. */
  goesToId: string | null;
  /** What a CHECK has to reach, such as "13". */
  difficulty: string | null;
  /** For a line that follows a CHECK: whether it follows a pass or a fail. */
  outcome: CheckOutcome | null;
}

export interface Conversation extends ConversationSummary {
  /** For authors only. */
  notes: string | null;
  /** Parents before children, siblings in order. */
  lines: ConversationLine[];
}

export interface CreateConversationRequest {
  name: string;
  notes?: string | null;
}

export type UpdateConversationRequest = Partial<CreateConversationRequest>;

export interface ConversationLineInput {
  id: string;
  /** Required for a new line; an existing line's kind can't change. */
  kind?: ConversationLineKind;
  parentId?: string | null;
  sortOrder?: number;
  text?: string;
  speakerId?: string | null;
  direction?: string | null;
  /** Replace the whole lists, in either form (see QuestNodeInput). */
  conditions?: StoryConditionInput[];
  outcomes?: StoryOutcomeInput[];
  onlyIf?: string[];
  makesTrue?: string[];
  goesToId?: string | null;
  difficulty?: string | null;
  /** Required for a line that follows a CHECK. */
  outcome?: CheckOutcome | null;
}

/**
 * Changes to a conversation's lines, saved together as one history entry.
 * Deleting a line deletes everything under it and every jump to it.
 */
export interface ConversationLineChange {
  lines?: ConversationLineInput[];
  deleteLineIds?: string[];
}

/**
 * A condition or outcome in words and where it is used, for clients from
 * before story facts.
 */
export interface QuestPhrase {
  text: string;
  madeTrueBy: QuestPhraseUse[];
  neededBy: QuestPhraseUse[];
}

export type QuestPhraseUse = StoryFactPlace;

export interface ImportQuestsRequest {
  /** Report what would move, and change nothing. Defaults to false. */
  dryRun?: boolean;
}

/**
 * What stays behind when a record becomes a quest, because a quest has no
 * place for it. Undoing the move brings it back with the record.
 */
export interface QuestImportLeftBehind {
  images: number;
  tags: string[];
  /** As the record shows them, such as "Given by: Mira". */
  relationships: string[];
  otherNames: string[];
  /** Status changes over the timeline, by label. */
  statusChanges: string[];
  /** Timeline events, lore articles, scenes, plot points, and maps that list the record. */
  listedIn: { kind: QuestImportListing; name: string }[];
  comments: number;
  /**
   * Values of fields the author added, and values a quest can't store, such
   * as a status the author made up.
   */
  fields: { label: string; value: string }[];
}

export type QuestImportListing =
  "event" | "article" | "scene" | "plot point" | "map";

/** A record of the old type, and the quest it becomes. */
export interface QuestImportItem {
  entityId: string;
  name: string;
  /** The new quest's address; null in a dry run. */
  questSlug: string | null;
  status: QuestStatus;
  /** False when the record was secret. */
  shownToPlayers: boolean;
  leftBehind: QuestImportLeftBehind;
}

export interface QuestImportResult {
  dryRun: boolean;
  /** The custom type that is moved and then deleted; null when there is none. */
  type: { name: string; slug: string } | null;
  /** Empty with a `type` when no record is left of it: only `fields` change. */
  quests: QuestImportItem[];
  /** Fields of other types that will refer to quests, such as "Sessions: Quest". */
  fields: string[];
  /** Other records whose links or field values change to point at the quests. */
  changedRecords: number;
  /**
   * Values that refer to a moved record from a field that isn't limited to
   * the old type, such as "Mira: Rival". They can't refer to a quest.
   */
  lostReferences: string[];
  /** Calculated fields that read the old type's fields and stop working. */
  brokenFormulas: string[];
}
