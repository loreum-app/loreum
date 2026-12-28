import { Project } from "./types";

export interface ProjectResponse extends Project {}

export interface ProjectListResponse {
  projects: Project[];
}

/** Content counts for a project. `entities` is keyed by entity type (CHARACTER, LOCATION, ...). */
export interface ProjectSummaryCounts {
  entities: Partial<Record<string, number>>;
  relationships: number;
  loreArticles: number;
  timelineEvents: number;
  eras: number;
  plotlines: number;
  works: number;
  tags: number;
}

export interface ProjectSummaryResponse {
  name: string;
  slug: string;
  description: string | null;
  counts: ProjectSummaryCounts;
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
