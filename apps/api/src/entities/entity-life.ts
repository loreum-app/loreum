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
 * An entity's life from its status changes, in timeline order: it starts at
 * the earliest change with a life-start label. A life-end change while the
 * entity is alive is a death, and a later life-start change undoes it (a
 * return, such as "Alive" after "Deceased"). `end` is the death no return
 * undid, if any. At one position a start counts before an end, whichever
 * order the two were listed in; end changes before the start are ignored.
 */
export function lifeOf(
  rows: readonly EntityStatusRow[],
  calendar: StatusCalendar,
): EntityLife {
  const placed = inTimelineOrder(rows, calendar.mode)
    .flatMap((row) => {
      const at = statusPosition(row, calendar.mode);
      return at === null ? [] : [{ row, at, kind: lifeLabelKind(row.status) }];
    })
    // Stable: changes at one position keep their order, starts first.
    .sort(
      (a, b) =>
        a.at - b.at || Number(a.kind === "end") - Number(b.kind === "end"),
    );
  let start: number | null = null;
  let alive = false;
  const deaths: NonNullable<EntityLife["deaths"]> = [];
  for (const change of placed) {
    if (change.kind === "start") {
      if (start === null) start = change.at;
      if (!alive) {
        alive = true;
        const last = deaths.at(-1);
        if (last && last.until === null) last.until = change.at;
      }
    } else if (change.kind === "end" && alive) {
      alive = false;
      const { row } = change;
      deaths.push({
        at: change.at,
        date: row.event
          ? dateLabel(row.event.date, row.event.dateValue, calendar)
          : dateLabel(row.date, row.dateValue, calendar),
        until: null,
      });
    }
  }
  const final = alive ? undefined : deaths.at(-1);
  return {
    start,
    end: final?.at ?? null,
    endDate: final?.date ?? null,
    deaths,
  };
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
  options: {
    includeSecret: boolean;
    calendar?: StatusCalendar;
    /** Status changes to leave out, by id (see story-cutoff.ts). */
    hiddenStatuses?: ReadonlySet<string>;
  },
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
    if (options.hiddenStatuses?.has(row.id)) continue;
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
 * before the start. The age stops at the life's final end; between a death
 * and a later return it keeps counting and notes the death.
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
