import {
  ageAtMoment,
  namesADay,
  ageKind,
  lifeLabelKind,
  type LifeInTime,
  type Moment,
} from "@loreum/references";
import type { EntityAge, EntityLife } from "@loreum/types";
import type { EntityType } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { dateText, type StatusCalendar } from "../timeline/era-calendar";
import {
  entityStatusesInclude,
  inTimelineOrder,
  loadStatusCalendar,
  statusDate,
  statusMoment,
  type EntityStatusRow,
} from "./entity-statuses";
import { secretRowsWhere, type SecretsShown } from "./shown-secrets";

/*
 * Where an entity's existence starts and ends, read from its status changes
 * (see lifeLabelKind for the labels), and its age at a moment. Only changes
 * that resolve to a timeline position count.
 */

/** An entity's life by when things happened; see lifeOf. */
export type DatedLife = LifeInTime;

/**
 * An entity's life from its status changes, in timeline order: it starts at
 * the earliest change with a life-start label. A life-end change while the
 * entity is alive is a death, and a later life-start change undoes it (a
 * return, such as "Alive" after "Deceased"). At one position a start counts
 * before an end, whichever order the two were listed in; end changes before
 * the start are ignored.
 */
export function lifeOf(
  rows: readonly EntityStatusRow[],
  calendar: StatusCalendar,
): DatedLife {
  const placed = inTimelineOrder(rows, calendar)
    .flatMap((row) => {
      const at = statusMoment(row, calendar);
      return at === null ? [] : [{ row, at, kind: lifeLabelKind(row.status) }];
    })
    // Stable: changes at one position keep their order, starts first.
    .sort(
      (a, b) =>
        a.at.first - b.at.first ||
        Number(a.kind === "end") - Number(b.kind === "end"),
    );
  let start: Moment | null = null;
  let alive = false;
  const deaths: { at: Moment; date: string | null; until: Moment | null }[] =
    [];
  for (const change of placed) {
    if (change.kind === "start") {
      start ??= change.at;
      if (!alive) {
        alive = true;
        const last = deaths.at(-1);
        if (last && last.until === null) last.until = change.at;
      }
    } else if (change.kind === "end" && alive) {
      alive = false;
      deaths.push({
        at: change.at,
        date: dateText(statusDate(change.row), calendar),
        until: null,
      });
    }
  }
  return { start, deaths };
}

/**
 * A life as responses give it, in positions: from the first day it can start
 * on to the last day it can end on. `end` is the death no return undid.
 */
export function lifeView({ start, deaths }: DatedLife): EntityLife {
  const final = deaths.at(-1);
  const holds = final && final.until === null ? final : undefined;
  return {
    start: start?.first ?? null,
    end: holds?.at.last ?? null,
    endDate: holds?.date ?? null,
    deaths: deaths.map(({ at, date, until }) => ({
      at: at.last,
      date,
      ...(namesADay(at) && { onDay: true as const }),
      until: until?.first ?? null,
    })),
  };
}

/**
 * The lives of a world's entities by entity id, from all of the world's
 * entities or the ones listed. Secret status changes count only as
 * `includeSecret` says; the public wiki passes false. Pass the world's
 * `calendar` when the caller has already loaded it; otherwise it is read
 * here. Entities without status changes are left out of the map.
 */
export async function loadEntityLives(
  db: Tx,
  projectId: string,
  entityIds: readonly string[] | "all",
  options: {
    includeSecret: SecretsShown;
    calendar?: StatusCalendar;
    /** Status changes to leave out, by id (see story-cutoff.ts). */
    hiddenStatuses?: ReadonlySet<string>;
  },
): Promise<Map<string, DatedLife>> {
  const lives = new Map<string, DatedLife>();
  if (entityIds !== "all" && entityIds.length === 0) return lives;
  const [rows, calendar] = await Promise.all([
    db.entityStatus.findMany({
      where: {
        entity: { projectId },
        ...(entityIds !== "all" && { entityId: { in: [...entityIds] } }),
        ...secretRowsWhere(options.includeSecret),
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
 * An entity's age at a moment, or null when none applies: the entity is
 * not a character or organization, it has no life start, `at` is open or
 * before the start. After the life's end the age stops at the end.
 */
export function ageAt(
  life: DatedLife | undefined,
  entityType: EntityType,
  at: Moment | null,
  calendar: StatusCalendar,
): EntityAge | null {
  if (!life || at === null) return null;
  return ageAtMoment(life, ageKind(entityType), at, calendar);
}
