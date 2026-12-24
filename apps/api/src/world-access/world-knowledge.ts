import type { KnowledgeAudience } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { timelineMode, type TimelineMode } from "../timeline/era-calendar";
import {
  boundEventSelect,
  boundPosition,
  type BoundEvent,
} from "../timeline/period-bounds";

/*
 * Who knows what, as reads need it: a world's grants and its players'
 * present. A grant shows a hidden record to a player when it is for all
 * players, for the player, or for a character the player has, and it is
 * active. The rules are in docs/superpowers/specs/
 * 2026-12-23-knowledge-and-secret-sections.md.
 */

/** A moment of the story: an event, or the date of one since deleted. */
export interface StoryMoment {
  eventId: string | null;
  /** Its start on the timeline; undefined when the calendar can't place it. */
  position: number | undefined;
  /** It was set to an event that was deleted without leaving its date. */
  lost: boolean;
}

/** A grant's `from` or a world's players' present, as stored. */
export interface StoredMoment {
  /** False when none was set. True without the rest when its event is lost. */
  set: boolean;
  event: BoundEvent | null;
  date: string | null;
  dateValue: number | null;
}

/**
 * The moment a stored one stands for; null when none was set. One whose event
 * was deleted without leaving a date is lost.
 */
export function storyMoment(
  stored: StoredMoment,
  mode: TimelineMode,
): StoryMoment | null {
  if (!stored.set) return null;
  const position = boundPosition(
    { ...stored, detachedEventId: null },
    "start",
    mode,
  );
  return {
    eventId: stored.event?.id ?? null,
    position: position ?? undefined,
    lost: position === null,
  };
}

/**
 * Whether a grant that holds from `from` is active at the players' present:
 * always without either, and otherwise when it doesn't start after it. Two
 * moments that can't be compared leave the grant inactive. A lost start is
 * never reached, and a lost players' present reaches no start, so losing an
 * event never shows a secret.
 */
export function isActive(
  from: StoryMoment | null,
  playersNow: StoryMoment | null,
): boolean {
  if (!from) return true;
  if (from.lost) return false;
  if (!playersNow) return true;
  if (from.eventId !== null && from.eventId === playersNow.eventId) return true;
  return (
    from.position !== undefined &&
    playersNow.position !== undefined &&
    from.position <= playersNow.position
  );
}

/** The columns of a grant that name what it is about. */
export const GRANT_TARGET_COLUMNS = [
  "entityId",
  "loreArticleId",
  "timelineEventId",
  "eraId",
  "relationshipId",
  "entityNameId",
  "entityStatusId",
  "questId",
  "sectionId",
] as const;

interface WorldGrant {
  targetId: string;
  audience: KnowledgeAudience;
  characterId: string | null;
  memberId: string | null;
  from: StoryMoment | null;
}

/** Everything that decides whom a world's hidden records are known to. */
export interface WorldKnowledge {
  playersNow: StoryMoment | null;
  grants: readonly WorldGrant[];
}

/** The project columns the players' present is read from. */
export const playersNowSelect = {
  timelineMode: true,
  playersNowSet: true,
  playersNowDate: true,
  playersNowValue: true,
  playersNowEvent: { select: boundEventSelect },
} as const;

interface PlayersNowRow {
  playersNowSet: boolean;
  playersNowDate: string | null;
  playersNowValue: number | null;
  playersNowEvent: BoundEvent | null;
}

export const storedPlayersNow = (project: PlayersNowRow): StoredMoment => ({
  set: project.playersNowSet,
  event: project.playersNowEvent,
  date: project.playersNowDate,
  dateValue: project.playersNowValue,
});

export function playersNowOf(
  project: PlayersNowRow & { timelineMode: string },
): StoryMoment | null {
  return storyMoment(
    storedPlayersNow(project),
    timelineMode(project.timelineMode),
  );
}

/** A grant's start as stored. */
export const fromOf = (row: {
  fromSet: boolean;
  fromEvent: BoundEvent | null;
  fromDate: string | null;
  fromDateValue: number | null;
}): StoredMoment => ({
  set: row.fromSet,
  event: row.fromEvent,
  date: row.fromDate,
  dateValue: row.fromDateValue,
});

export async function loadWorldKnowledge(
  db: Tx,
  projectId: string,
): Promise<WorldKnowledge> {
  const [project, rows] = await Promise.all([
    db.project.findUniqueOrThrow({
      where: { id: projectId },
      select: playersNowSelect,
    }),
    db.knowledgeGrant.findMany({
      where: { projectId },
      select: {
        entityId: true,
        loreArticleId: true,
        timelineEventId: true,
        eraId: true,
        relationshipId: true,
        entityNameId: true,
        entityStatusId: true,
        questId: true,
        sectionId: true,
        audience: true,
        characterId: true,
        memberId: true,
        fromSet: true,
        fromDate: true,
        fromDateValue: true,
        fromEvent: { select: boundEventSelect },
      },
    }),
  ]);
  const mode = timelineMode(project.timelineMode);
  return {
    playersNow: playersNowOf(project),
    grants: rows.flatMap((row) => {
      // A CHECK constraint keeps exactly one set.
      const column = GRANT_TARGET_COLUMNS.find((key) => row[key] !== null);
      if (!column) return [];
      return [
        {
          targetId: row[column]!,
          audience: row.audience,
          characterId: row.characterId,
          memberId: row.memberId,
          from: storyMoment(fromOf(row), mode),
        },
      ];
    }),
  };
}

/** The ids of what a player's grants reveal to them (no queries). */
export function revealedTo(
  knowledge: WorldKnowledge,
  player: {
    memberId: string | null;
    characterIds: ReadonlySet<string>;
    /** Stands in for the players' present while an author previews. */
    at?: StoryMoment;
  },
): Set<string> {
  const now = player.at ?? knowledge.playersNow;
  const reaches = (grant: WorldGrant) => {
    switch (grant.audience) {
      case "ALL_PLAYERS":
        return true;
      case "MEMBER":
        return player.memberId !== null && grant.memberId === player.memberId;
      case "CHARACTER":
        return (
          grant.characterId !== null &&
          player.characterIds.has(grant.characterId)
        );
    }
  };
  return new Set(
    knowledge.grants
      .filter((grant) => reaches(grant) && isActive(grant.from, now))
      .map((grant) => grant.targetId),
  );
}
