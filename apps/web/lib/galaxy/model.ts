import { holdsAt, type Period } from "@loreum/references";
import type {
  GalaxyEntity,
  GalaxyEvent,
  GalaxyPayload,
  GalaxyRelationship,
} from "@loreum/types";
import {
  sideRows,
  type SideRow,
} from "@/components/relationships/relationship-text";
import { withinTimeline } from "./view-range";

export interface GalaxyModel {
  payload: GalaxyPayload;
  byId: Map<string, GalaxyEntity>;
  relationshipById: Map<string, GalaxyRelationship>;
  /** Every relationship an entity is part of, in payload order. */
  relationshipsOf: Map<string, GalaxyRelationship[]>;
  /** Each entity's relationships read from its own side, outgoing first. */
  rowsOf: Map<string, SideRow<GalaxyEntity>[]>;
  /** The relationships the map draws: self-relationships are listed, never drawn. */
  drawn: GalaxyRelationship[];
  /** Relationships grouped by the two entities they connect. */
  pairs: Map<string, GalaxyRelationship[]>;
  /** Total relationships per entity, whatever the slider year. */
  degree: Map<string, number>;
  eventsOf: Map<string, GalaxyEvent[]>;
  /** The earlier of an entity's start and its first event; null when it has neither. */
  firstAppearance: Map<string, number | null>;
  /**
   * The span the time slider covers: the chosen view range, or the whole
   * timeline (`fullRange`). Null in a world with no timeline.
   */
  range: { start: number; end: number } | null;
  /** The whole timeline, whatever view range is chosen. */
  fullRange: { start: number; end: number } | null;
  /** Each entity's life as an open-ended period from its start, so isActiveAt allocates nothing. */
  startedFrom: Map<string, Period>;
  /** Each entity's life up to its end, or null when it has no end, so hasEndedAt allocates nothing. */
  endedFrom: Map<string, Period | null>;
}

/** The same key for both orders of a pair of entity ids. */
export function pairKey(a: string, b: string): string {
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

/** The entity id at the other end of a relationship from the viewer. */
export function otherEnd(rel: GalaxyRelationship, viewerId: string): string {
  return rel.sourceEntityId === viewerId
    ? rel.targetEntityId
    : rel.sourceEntityId;
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/**
 * The map's model. `viewRange` narrows the time slider to a span of the
 * timeline (see view-range.ts), fitted to the timeline; a span outside it,
 * or a world with no timeline, leaves the whole timeline.
 */
export function buildGalaxyModel(
  payload: GalaxyPayload,
  viewRange: { start: number; end: number } | null = null,
): GalaxyModel {
  const byId = new Map(payload.entities.map((e) => [e.id, e]));
  for (const rel of payload.relationships) {
    for (const id of [rel.sourceEntityId, rel.targetEntityId]) {
      if (!byId.has(id)) {
        throw new Error(
          `Galaxy payload relationship ${rel.id} references unknown entity ${id}`,
        );
      }
    }
  }
  const relationshipById = new Map(payload.relationships.map((r) => [r.id, r]));

  const relationshipsOf = new Map<string, GalaxyRelationship[]>();
  const pairs = new Map<string, GalaxyRelationship[]>();
  const drawn: GalaxyRelationship[] = [];
  for (const rel of payload.relationships) {
    pushTo(relationshipsOf, rel.sourceEntityId, rel);
    if (rel.targetEntityId === rel.sourceEntityId) continue;
    pushTo(relationshipsOf, rel.targetEntityId, rel);
    pushTo(pairs, pairKey(rel.sourceEntityId, rel.targetEntityId), rel);
    drawn.push(rel);
  }

  const rowsOf = new Map<string, SideRow<GalaxyEntity>[]>();
  const degree = new Map<string, number>();
  for (const entity of payload.entities) {
    const rels = relationshipsOf.get(entity.id) ?? [];
    degree.set(entity.id, rels.length);
    rowsOf.set(
      entity.id,
      sideRows({
        name: entity.name,
        sourceRelationships: rels
          .filter((r) => r.sourceEntityId === entity.id)
          .map((r) => ({
            ...r,
            targetEntity: byId.get(r.targetEntityId)!,
          })),
        targetRelationships: rels
          .filter((r) => r.targetEntityId === entity.id)
          .map((r) => ({
            ...r,
            sourceEntity: byId.get(r.sourceEntityId)!,
          })),
      }),
    );
  }

  const eventsOf = new Map<string, GalaxyEvent[]>();
  for (const event of payload.events) {
    for (const id of event.entityIds) pushTo(eventsOf, id, event);
  }

  const firstAppearance = new Map<string, number | null>();
  for (const entity of payload.entities) {
    const candidates = [
      entity.life.start,
      ...(eventsOf.get(entity.id) ?? []).map((e) => e.start),
    ].filter((position) => position !== null);
    firstAppearance.set(
      entity.id,
      candidates.length > 0 ? Math.min(...candidates) : null,
    );
  }

  return {
    payload,
    byId,
    relationshipById,
    relationshipsOf,
    rowsOf,
    drawn,
    pairs,
    degree,
    eventsOf,
    firstAppearance,
    range: withinTimeline(viewRange, payload.range) ?? payload.range,
    fullRange: payload.range,
    startedFrom: new Map(
      payload.entities.map((e) => [e.id, { start: e.life.start, end: null }]),
    ),
    endedFrom: new Map(
      payload.entities.map((e) => [
        e.id,
        e.life.end === null ? null : { start: null, end: e.life.end },
      ]),
    ),
  };
}

/** Whether an entity exists at the slider year; one with no life on the timeline exists throughout. */
export function existsAt(entity: GalaxyEntity, at: number): boolean {
  return holdsAt(entity.life, at);
}

/** Whether an entity's life has started at the slider year; one with no start always has. */
export function hasStartedAt(
  model: GalaxyModel,
  entityId: string,
  at: number,
): boolean {
  const started = model.startedFrom.get(entityId);
  return started === undefined || holdsAt(started, at);
}

/** Whether an entity's life has ended before the slider year; one with no end never has. */
export function hasEndedAt(
  model: GalaxyModel,
  entityId: string,
  at: number,
): boolean {
  const ended = model.endedFrom.get(entityId);
  return ended != null && !holdsAt(ended, at);
}

/**
 * Whether a relationship is drawn as active at the slider year: its period
 * holds and both entities have started. An entity's end doesn't end it.
 */
export function isActiveAt(
  model: GalaxyModel,
  rel: GalaxyRelationship,
  at: number,
): boolean {
  return (
    holdsAt(rel.period, at) &&
    holdsAt(model.startedFrom.get(rel.sourceEntityId)!, at) &&
    holdsAt(model.startedFrom.get(rel.targetEntityId)!, at)
  );
}

/**
 * How a pair's line is drawn at the slider year: dashed where everything that
 * holds is a membership, solid where any other relationship does too, since
 * that one says more about the two, and null where nothing holds.
 */
export function lineLook(
  model: GalaxyModel,
  relationships: readonly GalaxyRelationship[],
  at: number,
): "solid" | "dashed" | null {
  let look: "dashed" | null = null;
  for (const rel of relationships) {
    if (!isActiveAt(model, rel, at)) continue;
    if (rel.kind !== "membership") return "solid";
    look = "dashed";
  }
  return look;
}

/**
 * Relative to the slider: "ended" after the period's end, "later" before the
 * relationship can be active. A period that ended before an entity existed
 * returns "ended", which differs from the prototype and is accepted.
 */
export function connectionState(
  model: GalaxyModel,
  rel: GalaxyRelationship,
  at: number,
): "active" | "ended" | "later" {
  if (isActiveAt(model, rel, at)) return "active";
  const { end } = rel.period;
  return end !== null && !holdsAt({ start: null, end }, at) ? "ended" : "later";
}

export function activeDegree(
  model: GalaxyModel,
  entityId: string,
  at: number,
): number {
  return (model.relationshipsOf.get(entityId) ?? []).filter((rel) =>
    isActiveAt(model, rel, at),
  ).length;
}
