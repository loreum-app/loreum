import { SceneDraftStatus, WorkStatus } from "./types";

export interface CreatePlotlineRequest {
  name: string;
  description?: string;
  thematicStatement?: string;
  parentPlotlineSlug?: string;
}

export interface UpdatePlotlineRequest {
  name?: string;
  description?: string;
  thematicStatement?: string;
  sortOrder?: number;
}

export interface CreatePlotPointRequest {
  title: string;
  description?: string;
  label?: string;
  sequenceNumber?: number;
  sceneId?: string;
  timelineEventId?: string;
  entitySlugs?: string[];
  locationSlug?: string;
  /** Every location, main first; replaces them all. Not with locationSlug. */
  locationSlugs?: string[];
  /** Every plotline, main first; replaces them all. Not with plotlineSlug. */
  plotlineSlugs?: string[];
  /** Every POV character; replaces them all. Not with povCharacterSlug. */
  povCharacterSlugs?: string[];
}

export interface UpdatePlotPointRequest {
  title?: string;
  description?: string;
  label?: string;
  sequenceNumber?: number;
  sceneId?: string | null;
  timelineEventId?: string | null;
  entitySlugs?: string[];
  locationSlug?: string | null;
}

export interface CreateWorkRequest {
  title: string;
  chronologicalOrder: number;
  releaseOrder: number;
  synopsis?: string;
  status?: WorkStatus;
}

export interface UpdateWorkRequest {
  title?: string;
  chronologicalOrder?: number;
  releaseOrder?: number;
  synopsis?: string;
  status?: WorkStatus;
  publishManuscript?: boolean;
}

export interface CreateChapterRequest {
  title: string;
  sequenceNumber: number;
  notes?: string;
}

export interface UpdateChapterRequest {
  title?: string;
  sequenceNumber?: number;
  notes?: string;
}

export interface CreateSceneRequest {
  title?: string;
  sequenceNumber: number;
  chapterId: string;
  description?: string;
  plotlineSlug?: string;
  povCharacterSlug?: string;
  characterSlugs?: string[];
  locationSlug?: string;
  /** Every location, main first; replaces them all. Not with locationSlug. */
  locationSlugs?: string[];
  /** Every plotline, main first; replaces them all. Not with plotlineSlug. */
  plotlineSlugs?: string[];
  /** Every POV character; replaces them all. Not with povCharacterSlug. */
  povCharacterSlugs?: string[];
  timelineEventId?: string;
  styleNotes?: string;
  content?: string;
  draftStatus?: SceneDraftStatus;
}

export interface UpdateSceneRequest {
  title?: string;
  sequenceNumber?: number;
  description?: string;
  plotlineSlug?: string | null;
  povCharacterSlug?: string;
  characterSlugs?: string[];
  locationSlug?: string;
  /** Every location, main first; replaces them all. Not with locationSlug. */
  locationSlugs?: string[];
  /** Every plotline, main first; replaces them all. Not with plotlineSlug. */
  plotlineSlugs?: string[];
  /** Every POV character; replaces them all. Not with povCharacterSlug. */
  povCharacterSlugs?: string[];
  timelineEventId?: string | null;
  styleNotes?: string;
  content?: string | null;
  draftStatus?: SceneDraftStatus;
  /**
   * SHA-256 (hex) of the content this edit started from. When sent, the save
   * is refused with 409 if the stored content has changed since.
   */
  baseContentHash?: string;
}

/** The complete new order of a work's chapters. */
export interface ReorderChaptersRequest {
  chapterIds: string[];
}

/**
 * The complete new order of a chapter's scenes. Ids of scenes in other
 * chapters of the same work move those scenes here.
 */
export interface ReorderScenesRequest {
  sceneIds: string[];
}

/** The complete new order of a plotline's plot points. */
export interface ReorderPlotPointsRequest {
  plotPointIds: string[];
}
