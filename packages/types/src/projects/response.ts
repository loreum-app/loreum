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
