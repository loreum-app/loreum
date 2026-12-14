import { ageAtPosition, ageKind, lifeLabelKind } from "@loreum/references";
import type { EntityAge, EntityLife } from "@loreum/types";
import type { EntityType } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import type { TimelineMode } from "../timeline/era-calendar";
import {
  dateLabel,
  entityStatusesInclude,
  inTimelineOrder,
  loadStatusCalendar,
  statusPosition,
  type EntityStatusRow,
  type StatusCalendar,
} from "./entity-statuses";

/*
 * Where an entity's existence starts and ends, read from its status changes
 * (see lifeLabelKind for the labels), and its age at a moment. Only changes
 * that resolve to a timeline position count.
 */

/**
 * An entity's life from its status changes: the earliest change with a
 * life-start label, and the first change with a life-end label at or after
 * its position in timeline order. An end at the start's own position counts
 * whichever order the two were listed in; end changes before the start are
 * ignored. A later change with a life-start label after an end undoes it, so
 * a character who dies and comes back (Deceased, then Alive) has no end until
 * the next one.
 */
export function lifeOf(
  rows: readonly EntityStatusRow[],
  calendar: StatusCalendar,
): EntityLife {
  const placed = inTimelineOrder(rows, calendar.mode).flatMap((row) => {
    const at = statusPosition(row, calendar.mode);
    return at === null ? [] : [{ row, at, kind: lifeLabelKind(row.status) }];
  });
  const start = placed.find((change) => change.kind === "start");
  if (!start) return { start: null, end: null, endDate: null };
  let end: (typeof placed)[number] | null = null;
  for (const change of placed) {
    if (change === start) continue;
    if (change.kind === "end" && change.at >= start.at) end ??= change;
    else if (change.kind === "start" && end) end = null;
  }
  if (!end) return { start: start.at, end: null, endDate: null };
  const { row } = end;
  const endDate = row.event
    ? dateLabel(row.event.date, row.event.dateValue, calendar)
    : dateLabel(row.date, row.dateValue, calendar);
  return { start: start.at, end: end.at, endDate };
}

/**
 * The lives of a world's entities by entity id, from all of the world's
 * entities or the ones listed. Secret status changes count only with
 * `includeSecret`, which the public wiki never sets. Pass the world's
 * `calendar` when the caller has already loaded it; otherwise it is read
 * here. Entities without status changes are left out of the map.
 */
export async function loadEntityLives(
  db: Tx,
  projectId: string,
  entityIds: readonly string[] | "all",
  options: { includeSecret: boolean; calendar?: StatusCalendar },
): Promise<Map<string, EntityLife>> {
  const lives = new Map<string, EntityLife>();
  if (entityIds !== "all" && entityIds.length === 0) return lives;
  const [rows, calendar] = await Promise.all([
    db.entityStatus.findMany({
      where: {
        entity: { projectId },
        ...(entityIds !== "all" && { entityId: { in: [...entityIds] } }),
        ...(!options.includeSecret && { secret: false }),
      },
      include: entityStatusesInclude.include,
    }),
    options.calendar ?? loadStatusCalendar(db, projectId),
  ]);
  const byEntity = new Map<string, EntityStatusRow[]>();
  for (const row of rows) {
    const entityRows = byEntity.get(row.entityId);
    if (entityRows) entityRows.push(row);
    else byEntity.set(row.entityId, [row]);
  }
  for (const [entityId, entityRows] of byEntity) {
    lives.set(entityId, lifeOf(entityRows, calendar));
  }
  return lives;
}

/**
 * An entity's age at position `at`, or null when none applies: the entity is
 * not a character or organization, it has no life start, `at` is open or
 * before the start. After the life's end the age stops at the end.
 */
export function ageAt(
  life: EntityLife | undefined,
  entityType: EntityType,
  at: number | null,
  mode: TimelineMode,
): EntityAge | null {
  if (!life || at === null) return null;
  return ageAtPosition(life, ageKind(entityType), at, mode);
}
