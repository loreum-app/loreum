import type { ExpectsValues } from "../api/types";
import type { BuiltInPlotStructureKey, PlotBeat } from "./plot-structures";
import { SceneDraftStatus, WorkFormat, WorkStatus } from "./types";

export interface CreatePlotlineRequest {
  name: string;
  description?: string;
  thematicStatement?: string;
  parentPlotlineSlug?: string;
  /** Starts it with one plot point for each beat. Not with structureId. */
  builtInStructure?: BuiltInPlotStructureKey;
  /** One of the writer's own structures. Not with builtInStructure. */
  structureId?: string;
}

/** Saves a plotline's plot points, in order, as a structure. */
export interface CreatePlotStructureRequest {
  name: string;
  description?: string | null;
  plotlineSlug: string;
}

export type PlotBeatInput = Pick<PlotBeat, "name"> & Partial<PlotBeat>;

/** Changes no plotline already made from the structure. */
export interface UpdatePlotStructureRequest {
  name?: string;
  description?: string | null;
  /** Every beat, in order; replaces them all. */
  beats?: PlotBeatInput[];
}

export interface UpdatePlotlineRequest extends ExpectsValues {
  name?: string;
  description?: string;
  thematicStatement?: string;
  sortOrder?: number;
}

export interface CreatePlotPointRequest {
  title: string;
  description?: string;
  label?: string;
  guidance?: string | null;
  targetPosition?: number | null;
  sequenceNumber?: number;
  sceneId?: string;
  timelineEventId?: string;
  entitySlugs?: string[];
  locationSlug?: string;
}

export interface UpdatePlotPointRequest extends ExpectsValues {
  title?: string;
  description?: string;
  label?: string;
  guidance?: string | null;
  targetPosition?: number | null;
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
  format?: WorkFormat;
}

export interface UpdateWorkRequest extends ExpectsValues {
  title?: string;
  chronologicalOrder?: number;
  releaseOrder?: number;
  synopsis?: string;
  status?: WorkStatus;
  format?: WorkFormat;
  publishManuscript?: boolean;
}

export interface CreateChapterRequest {
  title: string;
  sequenceNumber: number;
  notes?: string;
}

export interface UpdateChapterRequest extends ExpectsValues {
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

export interface UpdateSceneRequest extends ExpectsValues {
  title?: string;
  sequenceNumber?: number;
  description?: string;
  plotlineSlug?: string | null;
  povCharacterSlug?: string;
  characterSlugs?: string[];
  /** Adds to the cast, and removes from it. Not with characterSlugs. */
  addCharacterSlugs?: string[];
  removeCharacterSlugs?: string[];
  locationSlug?: string;
  /** Every location, main first; replaces them all. Not with locationSlug. */
  locationSlugs?: string[];
  /** Changes some locations. Not with locationSlugs or locationSlug. */
  addLocationSlugs?: string[];
  removeLocationSlugs?: string[];
  /** Every plotline, main first; replaces them all. Not with plotlineSlug. */
  plotlineSlugs?: string[];
  /** Changes some plotlines. Not with plotlineSlugs or plotlineSlug. */
  addPlotlineSlugs?: string[];
  removePlotlineSlugs?: string[];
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
