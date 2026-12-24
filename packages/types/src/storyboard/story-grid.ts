import type { PlotlineSummary, SceneDraftStatus, WorkSummary } from "./types";

/**
 * A work's scenes against its characters, plotlines, and places. Scenes and
 * quests name records by id, and each record is listed once, by name.
 */
export interface StoryGrid {
  work: Pick<WorkSummary, "id" | "title" | "slug" | "format">;
  /** Everyone and everything in the cast of a row. */
  characters: StoryGridCharacter[];
  /** Every plotline of the world, also one no scene has. */
  plotlines: PlotlineSummary[];
  /** The places of the rows. */
  places: StoryGridPlace[];
  /** In reading order. */
  parts: StoryGridPart[];
}

export interface StoryGridPlace {
  id: string;
  name: string;
  slug: string;
}

export interface StoryGridCharacter extends StoryGridPlace {
  /** CHARACTER or ITEM: a cast can hold both. */
  type: string;
  /** The custom item type's slug, which routes the item; null otherwise. */
  itemTypeSlug: string | null;
}

/** A chapter, act, or mission. */
export interface StoryGridPart {
  id: string;
  title: string;
  sequenceNumber: number;
  /** In reading order. */
  scenes: StoryGridScene[];
  /** By name. Empty in a world without quests. */
  quests: StoryGridQuest[];
}

export interface StoryGridScene {
  id: string;
  title: string | null;
  draftStatus: SceneDraftStatus;
  characters: { id: string; isPov: boolean; role: string | null }[];
  /** Main first. */
  plotlines: string[];
  /** The plot points that link to the scene. */
  plotPoints: { plotlineId: string; title: string }[];
  /** Main first. */
  places: string[];
}

export interface StoryGridQuest {
  id: string;
  name: string;
  slug: string;
  /** Null when nobody or an organization gives it. */
  giverId: string | null;
  /** The giver, the characters on its steps, and who speaks in it. */
  characters: string[];
  /** The quest's own place, then those of its steps. */
  places: string[];
}
