export type WorkStatus =
  "concept" | "outlining" | "drafting" | "revision" | "complete";

/** What a work is. WORK_FORMAT_RULES names its parts. */
export type WorkFormat = "NOVEL" | "FILM" | "TV_SEASON" | "GAME" | "CAMPAIGN";

export interface WorkFormatRules {
  /** The format's name. */
  label: string;
  /** What one part (a Chapter) is called, and several of them. */
  part: string;
  parts: string;
  /** Whether authors mark whose point of view a scene is told from. */
  pov: boolean;
}

/** What a work's format changes. The API and web app both read it. */
export const WORK_FORMAT_RULES: Record<WorkFormat, WorkFormatRules> = {
  NOVEL: { label: "Novel", part: "Chapter", parts: "Chapters", pov: true },
  FILM: { label: "Film", part: "Act", parts: "Acts", pov: false },
  TV_SEASON: {
    label: "TV season",
    part: "Episode",
    parts: "Episodes",
    pov: false,
  },
  GAME: { label: "Game", part: "Mission", parts: "Missions", pov: false },
  CAMPAIGN: {
    label: "Campaign",
    part: "Adventure",
    parts: "Adventures",
    pov: false,
  },
};

/** One part and several, as written inside a sentence: "episode", "episodes". */
export function partNouns(format: WorkFormat): { one: string; many: string } {
  const { part, parts } = WORK_FORMAT_RULES[format];
  return { one: part.toLowerCase(), many: parts.toLowerCase() };
}

/** How far a scene's manuscript has come. */
export type SceneDraftStatus = "outline" | "drafting" | "revising" | "final";

export interface Plotline {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  description: string | null;
  thematicStatement: string | null;
  parentPlotlineId: string | null;
  /** The name of the structure it started from; null when it started blank. */
  structureName: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  childPlotlines?: Plotline[];
  plotPoints?: PlotPoint[];
  scenes?: SceneSummary[];
}

/** Where a scene falls in its work. */
export interface ScenePlace {
  /** The middle of the scene, from 0 (the work's start) to 1 (its end). */
  position: number;
  /** "scenes" when no scene of the work has words yet. */
  countedIn: "words" | "scenes";
  work: { id: string; title: string; slug: string };
}

export interface PlotPoint {
  id: string;
  plotlineId: string;
  sequenceNumber: number;
  title: string;
  description: string | null;
  label: string | null;
  /** What the beat is for, copied from the structure. Authors only. */
  guidance: string | null;
  /** Where the beat usually falls, from 0 to 1. Authors only. */
  targetPosition: number | null;
  sceneId: string | null;
  timelineEventId: string | null;
  entityId: string | null;
  createdAt: string;
  updatedAt: string;
  scene?: { id: string; title: string | null } | null;
  /** Where its scene falls in the scene's work; null without a scene. */
  scenePlace?: ScenePlace | null;
  timelineEvent?: { id: string; name: string; date: string } | null;
  entity?: { id: string; name: string; slug: string } | null;
}

export interface Work {
  id: string;
  projectId: string;
  title: string;
  slug: string;
  chronologicalOrder: number;
  releaseOrder: number;
  synopsis: string | null;
  status: WorkStatus;
  format: WorkFormat;
  /** Whether the public wiki shows the scenes' manuscript text. */
  publishManuscript: boolean;
  createdAt: string;
  updatedAt: string;
  chapters?: Chapter[];
  /** Words across every scene's manuscript. */
  wordCount?: number;
}

export interface WorkSummary {
  id: string;
  title: string;
  slug: string;
  status: WorkStatus;
  format: WorkFormat;
  releaseOrder: number;
  chronologicalOrder: number;
}

export interface PlotlineSummary {
  id: string;
  name: string;
  slug: string;
}

export interface Chapter {
  id: string;
  workId: string;
  title: string;
  sequenceNumber: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  scenes?: SceneSummary[];
  /** Words across the chapter's scene manuscripts. */
  wordCount?: number;
}

export interface SceneCharacterRef {
  entityId: string;
  role: string | null;
  isPov: boolean;
  entity: {
    id: string;
    name: string;
    slug: string;
    /** CHARACTER or ITEM: a cast can hold both. */
    type: string;
    /** The custom item type's slug, which routes the item; null otherwise. */
    itemTypeSlug: string | null;
    /**
     * The name that applies at the scene's timeline event, when it is not
     * the main name; null when the main name applies or the scene has no
     * event. Single-scene reads and scene lists only.
     */
    displayName?: string | null;
    /** The age at the scene's timeline event, from status changes. */
    age?: import("../relationships").EntityAge | null;
  };
}

/** A character or item a scene's text links to that is not in its cast. */
export interface SceneCastSuggestion {
  id: string;
  name: string;
  slug: string;
  type: "CHARACTER" | "ITEM";
}

export interface Scene {
  id: string;
  chapterId: string;
  title: string | null;
  sequenceNumber: number;
  description: string | null;
  /** Manuscript prose (Markdown). Scene lists leave it out; read one scene for it. */
  content?: string | null;
  /** Computed from content on every save. */
  wordCount: number;
  draftStatus: SceneDraftStatus;
  styleNotes?: string | null;
  plotlineId: string | null;
  locationId: string | null;
  timelineEventId: string | null;
  createdAt: string;
  updatedAt: string;
  plotline?: PlotlineSummary | null;
  characters?: SceneCharacterRef[];
  /** The main location (also first in `locations`). */
  location?: { id: string; name: string; slug: string } | null;
  /** Only on a single scene read: see SceneCastSuggestion. */
  castSuggestions?: SceneCastSuggestion[];
  /** Every location of the scene, main first. */
  locations?: { id: string; name: string; slug: string }[];
  /** Every plotline of the scene, main first. */
  plotlines?: { id: string; name: string; slug: string }[];
}

export interface SceneSummary {
  id: string;
  title: string | null;
  sequenceNumber: number;
  description: string | null;
  characters?: SceneCharacterRef[];
  location?: { id: string; name: string; slug: string } | null;
}
