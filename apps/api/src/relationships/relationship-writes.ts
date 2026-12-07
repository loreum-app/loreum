import { BadRequestException } from "@nestjs/common";
import type { EntityNameBoundInput } from "@loreum/types";
import type { Tx } from "../audit/record-snapshot";
import type { StatusCalendar } from "../entities/entity-statuses";
import {
  assertPeriodOrder,
  boundPosition,
  checkBound,
  type CheckedBound,
  keptDetachment,
  loadBoundEvents,
  type BoundSide,
} from "../timeline/period-bounds";
import type { RelationshipRow } from "./relationship-view";

const MAX_LABEL_LENGTH = 100;

const EMPTY_BOUND: Omit<CheckedBound, "position"> = {
  eventId: null,
  date: null,
  dateValue: null,
};

interface LabelInput {
  label?: string;
  targetLabel?: string | null;
  /** Deprecated; see prepareLabels. */
  bidirectional?: boolean;
}

export interface PreparedLabels {
  label: string;
  targetLabel: string | null;
}

function checkLabel(raw: string, what: string): string {
  const text = raw.trim();
  if (text.length === 0) {
    throw new BadRequestException(`The ${what} can't be empty.`);
  }
  if (text.length > MAX_LABEL_LENGTH) {
    throw new BadRequestException(
      `The ${what} is longer than ${MAX_LABEL_LENGTH} characters.`,
    );
  }
  return text;
}

/**
 * The labels to store for a write. Labels are trimmed and 1 to 100 characters;
 * an empty `targetLabel` makes the relationship one-way. Omitted labels keep
 * the stored ones. Older clients that send `bidirectional: true` and no
 * `targetLabel` get the same label on both sides; `bidirectional: false` is
 * ignored, so it never erases a stored other-side label.
 */
export function prepareLabels(
  input: LabelInput,
  stored?: PreparedLabels,
): PreparedLabels {
  const label =
    input.label !== undefined
      ? checkLabel(input.label, "label")
      : stored?.label;
  if (label === undefined) {
    throw new BadRequestException("The label can't be empty.");
  }

  let targetLabel: string | null;
  if (input.targetLabel !== undefined) {
    targetLabel =
      input.targetLabel === null || input.targetLabel.trim() === ""
        ? null
        : checkLabel(input.targetLabel, "other-side label");
  } else if (input.bidirectional === true) {
    targetLabel = label;
  } else {
    targetLabel = stored?.targetLabel ?? null;
  }
  return { label, targetLabel };
}

interface PeriodInput {
  start?: EntityNameBoundInput | null;
  end?: EntityNameBoundInput | null;
}

/** The columns of a relationship's period, in the form to store. */
export interface PeriodColumns {
  startEventId: string | null;
  startDate: string | null;
  startDateValue: number | null;
  startDetachedEventId: string | null;
  endEventId: string | null;
  endDate: string | null;
  endDateValue: number | null;
  endDetachedEventId: string | null;
}

/**
 * The period columns for a write. A side the request leaves out keeps what is
 * stored; a side it sends is checked (see checkBound) and replaces it. A side
 * that stays at the same place keeps the event it lost to a delete. The
 * period may not end before it starts.
 */
export async function preparePeriod(
  db: Tx,
  projectId: string,
  input: PeriodInput,
  calendar: StatusCalendar,
  stored?: RelationshipRow,
): Promise<PeriodColumns> {
  const eventsById = await loadBoundEvents(db, projectId, [
    input.start,
    input.end,
  ]);
  const subject = "this relationship";

  const side = (which: BoundSide) => {
    const columns = (row: RelationshipRow) => ({
      eventId: row[`${which}EventId`],
      date: row[`${which}Date`],
      dateValue: row[`${which}DateValue`],
    });
    const sent = input[which];
    if (sent === undefined) {
      const kept = stored ? columns(stored) : null;
      const position =
        stored &&
        boundPosition(
          {
            event: stored[`${which}Event`],
            date: stored[`${which}Date`],
            dateValue: stored[`${which}DateValue`],
            detachedEventId: stored[`${which}DetachedEventId`],
          },
          which,
          calendar.mode,
        );
      return {
        eventId: kept?.eventId ?? null,
        date: kept?.date ?? null,
        dateValue: kept?.dateValue ?? null,
        detachedEventId: stored?.[`${which}DetachedEventId`] ?? null,
        position: typeof position === "number" ? position : null,
      };
    }
    const checked = checkBound(
      sent,
      which,
      subject,
      calendar.mode,
      calendar.labels,
      eventsById,
    );
    const after = {
      eventId: checked?.eventId ?? null,
      date: checked?.date ?? null,
      dateValue: checked?.dateValue ?? null,
    };
    return {
      ...after,
      detachedEventId: keptDetachment(
        calendar.mode,
        stored && {
          marker: stored[`${which}DetachedEventId`],
          ...columns(stored),
        },
        after,
      ),
      position: checked?.position ?? null,
    };
  };

  const start = side("start");
  const end = side("end");
  const placed = (bound: { position: number | null }) =>
    bound.position === null
      ? null
      : { ...EMPTY_BOUND, position: bound.position };
  assertPeriodOrder(placed(start), placed(end), subject);

  return {
    startEventId: start.eventId,
    startDate: start.date,
    startDateValue: start.dateValue,
    startDetachedEventId: start.detachedEventId,
    endEventId: end.eventId,
    endDate: end.date,
    endDateValue: end.dateValue,
    endDetachedEventId: end.detachedEventId,
  };
}
