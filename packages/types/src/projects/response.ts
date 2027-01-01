import type { SceneDraftStatus } from "../storyboard/types";
import { Project } from "./types";

export interface ProjectResponse extends Project {}

export interface ProjectListResponse {
  projects: Project[];
}

/** A custom entity type, and how many of its records the caller may see. */
export interface EntityTypeCount {
  id: string;
  slug: string;
  name: string;
  icon: string | null;
  color: string | null;
  count: number;
}

/**
 * Content counts for a project, of what the caller may see. `entities` is
 * keyed by built-in type (CHARACTER, LOCATION, ...); its ITEM count holds the
 * records of every custom type, and the items without one.
 */
export interface ProjectSummaryCounts {
  entities: Partial<Record<string, number>>;
  /** By name. Players and readers get only the types they may see. */
  entityTypes: EntityTypeCount[];
  /** Items that have no custom type. */
  untypedItems: number;
  relationships: number;
  loreArticles: number;
  timelineEvents: number;
  eras: number;
  plotlines: number;
  works: number;
  tags: number;
  quests: number;
  maps: number;
}

export interface ProjectSummaryWriting {
  /** Words of the scenes' manuscripts; for a reader, of published works only. */
  words: number;
  scenes: number;
  /** Only authors receive it. */
  scenesByDraftStatus?: Record<SceneDraftStatus, number>;
}

/** Records that an author may want to finish. */
export interface ProjectSummaryAttention {
  charactersWithoutDescription: number;
  /** 0 in a world without quests. */
  questsWithoutGiver: number;
}

export interface ProjectSummaryResponse {
  name: string;
  slug: string;
  description: string | null;
  counts: ProjectSummaryCounts;
  /** Absent when the caller can't open the storyboard. */
  writing?: ProjectSummaryWriting;
  /** Only authors receive it. */
  attention?: ProjectSummaryAttention;
}

/** What a download of a work's text as a book file is asked for. */
export interface ManuscriptDownload {
  /** The work's slug. */
  work: string;
  format: "docx" | "epub";
  /** How a Word file is laid out; an EPUB has one layout. */
  layout: "standard" | "plain";
  /** Whether headings have the part's name and number before its title. */
  headings: "numbered" | "titles";
  /** The parts to download; all of them when left out. */
  chapterIds?: string[];
  /** Written in the file as typed; empty for none. */
  author: string;
  /** The text's language, as a BCP 47 tag such as "en-GB". */
  language: string;
}

/** Whether a project may have a full export now, from GET /projects/:slug/export/allowance. */
export interface FullExportAllowance {
  /** `unknown` while the limits cannot be read. */
  state: "allowed" | "refused" | "unknown";
  /** The code a full export would be refused with now, else null. */
  reason: "full_export_used" | "full_export_starts_used" | null;
  /** When a full export is next allowed, while refused; else null. */
  nextAllowedAt: string | null;
  /** Full exports started in the last 24 hours, completed or not. */
  startsUsed: number | null;
  startsRemaining: number | null;
}
