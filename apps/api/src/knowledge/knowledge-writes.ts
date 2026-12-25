import { BadRequestException } from "@nestjs/common";
import {
  KNOWLEDGE_NOTE_MAX,
  type KnowledgeGrantInput,
  type KnowledgeKind,
  type KnowledgeRecipient,
  type RecordKnowledgeChange,
} from "@loreum/types";
import { Prisma, type KnowledgeAudience } from "../../generated/prisma/client";
import type { Tx } from "../audit/record-snapshot";
import { loadStatusCalendar } from "../entities/entity-statuses";
import type { StatusCalendar } from "../timeline/era-calendar";
import { displayName } from "../members/member-abilities";
import {
  boundEventSelect,
  checkBound,
  keptDetachment,
  loadBoundEvents,
} from "../timeline/period-bounds";
import {
  fromOf,
  type GRANT_TARGET_COLUMNS,
} from "../world-access/world-knowledge";
import { momentView } from "./moment-view";

/*
 * Saving who knows something. Each function runs in the transaction of the
 * change it belongs to, once the record is locked, so the record's text and
 * who may read it are committed together. The caller records the change in
 * the record's history, which holds its grants.
 */

/** The most characters and players one record can be known to. */
export const MAX_GRANTS = 200;

export type TargetColumn = (typeof GRANT_TARGET_COLUMNS)[number];

export const TARGET_COLUMN: Record<KnowledgeKind, TargetColumn> = {
  entity: "entityId",
  lore: "loreArticleId",
  event: "timelineEventId",
  era: "eraId",
  relationship: "relationshipId",
  name: "entityNameId",
  status: "entityStatusId",
  quest: "questId",
  section: "sectionId",
};

export const grantInclude = {
  character: { select: { id: true, name: true, slug: true } },
  member: {
    select: { id: true, user: { select: { name: true, username: true } } },
  },
  fromEvent: { select: boundEventSelect },
} satisfies Prisma.KnowledgeGrantInclude;

export type GrantRow = Prisma.KnowledgeGrantGetPayload<{
  include: typeof grantInclude;
}>;

/**
 * Applies a change to who knows one thing, and tells whether anything
 * changed. Only the recipients it names are touched. A recipient to add must
 * be a character or a current player of this world, or the whole save is
 * refused; one to remove who has no grant is ignored.
 */
export async function writeKnowledge(
  tx: Tx,
  projectId: string,
  kind: KnowledgeKind,
  id: string,
  change: RecordKnowledgeChange | null | undefined,
): Promise<boolean> {
  const set = change?.set ?? [];
  const remove = change?.remove ?? [];
  if (!set.length && !remove.length) return false;
  const column = TARGET_COLUMN[kind];
  const recipients = set.map(recipientOf);
  const names = await recipientNames(tx, projectId, recipients);
  const removed = new Set(
    remove.map((named) => recipientKey(recipientOf(named))),
  );
  const seen = new Set(removed);
  for (const key of recipients.map(recipientKey)) {
    if (seen.has(key)) {
      throw new BadRequestException(
        `${names.get(key)} is listed twice. List each character and player once.`,
      );
    }
    seen.add(key);
  }

  const stored = new Map(
    (
      await tx.knowledgeGrant.findMany({
        where: { projectId, [column]: id },
        include: grantInclude,
      })
    ).map((row) => [recipientKey(row), row]),
  );
  const deleted = [...stored].filter(([key]) => removed.has(key));
  if (deleted.length) {
    await tx.knowledgeGrant.deleteMany({
      where: { id: { in: deleted.map(([, row]) => row.id) } },
    });
  }
  let changed = deleted.length > 0;
  if (!set.length) return changed;

  const calendar = await loadStatusCalendar(tx, projectId);
  const events = await loadBoundEvents(
    tx,
    projectId,
    set.map((grant) => grant.from),
  );
  let created = 0;
  for (const [index, grant] of set.entries()) {
    const recipient = recipients[index]!;
    const key = recipientKey(recipient);
    const before = stored.get(key);
    const who = names.get(key)!;
    const data = {
      ...fromColumns(grant.from, before, who, calendar, events),
      note: checkedNote(grant.note, before?.note ?? null, who),
    };
    if (!before) {
      await tx.knowledgeGrant.create({
        data: { projectId, [column]: id, ...recipient, ...data },
      });
      created += 1;
      changed = true;
    } else if (!sameColumns(before, data)) {
      await tx.knowledgeGrant.update({ where: { id: before.id }, data });
      changed = true;
    }
  }
  if (created && stored.size - deleted.length + created > MAX_GRANTS) {
    throw new BadRequestException(
      `At most ${MAX_GRANTS} characters and players can be listed. Choose all players when everyone knows it.`,
    );
  }
  return changed;
}

/**
 * Applies the changes sent with an entity's other names or status changes,
 * once the rows are written. A row's position is its place in the list, which
 * also finds the row of a new one.
 */
export async function writeListKnowledge(
  tx: Tx,
  projectId: string,
  kind: "name" | "status",
  entityId: string,
  inputs: readonly { knowledge?: RecordKnowledgeChange | null }[],
): Promise<void> {
  if (!inputs.some((input) => input.knowledge)) return;
  const query = {
    where: { entityId },
    select: { id: true, position: true },
  } as const;
  const rows =
    kind === "name"
      ? await tx.entityName.findMany(query)
      : await tx.entityStatus.findMany(query);
  const idAt = new Map(rows.map((row) => [row.position, row.id]));
  for (const [position, { knowledge }] of inputs.entries()) {
    if (!knowledge) continue;
    await writeKnowledge(tx, projectId, kind, idAt.get(position)!, knowledge);
  }
}

/** A note to store. The limit applies only to a note the save changes. */
function checkedNote(
  sent: string | null | undefined,
  stored: string | null,
  who: string,
): string | null {
  const note = sent?.trim() || null;
  if (note !== null && note !== stored && note.length > KNOWLEDGE_NOTE_MAX) {
    throw new BadRequestException(
      `The note for ${who === "All players" ? "all players" : who} is longer than ${KNOWLEDGE_NOTE_MAX} characters.`,
    );
  }
  return note;
}

/**
 * The name of each recipient, by recipientKey. Refuses one that isn't a
 * character or a current player of this world.
 */
async function recipientNames(
  tx: Tx,
  projectId: string,
  recipients: readonly Recipient[],
): Promise<Map<string, string>> {
  const idsOf = (column: "characterId" | "memberId") =>
    recipients.flatMap((recipient) => recipient[column] ?? []);
  const characters = await tx.entity.findMany({
    where: { projectId, type: "CHARACTER", id: { in: idsOf("characterId") } },
    select: { id: true, name: true },
  });
  const members = await tx.worldMember.findMany({
    where: {
      projectId,
      role: "PLAYER",
      status: { not: "REMOVED" },
      id: { in: idsOf("memberId") },
    },
    select: { id: true, user: { select: { name: true, username: true } } },
  });
  const byId = new Map([
    ...characters.map(({ id, name }) => [id, name] as const),
    ...members.map(({ id, user }) => [id, displayName(user)] as const),
  ]);
  return new Map(
    recipients.map((recipient) => {
      const id = recipient.characterId ?? recipient.memberId;
      const name = id === null ? "All players" : byId.get(id);
      if (name === undefined) {
        throw new BadRequestException(
          recipient.audience === "CHARACTER"
            ? `No character in this world has the id "${id}".`
            : `No player in this world has the member id "${id}".`,
        );
      }
      return [recipientKey(recipient), name];
    }),
  );
}

interface Recipient {
  audience: KnowledgeAudience;
  characterId: string | null;
  memberId: string | null;
}

/** Whom a request names; refuses one whose ids don't fit its audience. */
function recipientOf(named: KnowledgeRecipient): Recipient {
  const recipient = {
    audience: named.audience,
    characterId: named.character?.id ?? null,
    memberId: named.member?.id ?? null,
  };
  const fits =
    (recipient.characterId !== null) === (named.audience === "CHARACTER") &&
    (recipient.memberId !== null) === (named.audience === "MEMBER");
  if (!fits) {
    throw new BadRequestException(
      "A CHARACTER grant names a character, a MEMBER grant names a member, and an ALL_PLAYERS grant names neither.",
    );
  }
  return recipient;
}

const recipientKey = (row: Recipient) =>
  `${row.audience}:${row.characterId ?? row.memberId ?? ""}`;

/** The columns that hold when a grant starts. */
interface FromColumns {
  fromSet: boolean;
  fromEventId: string | null;
  fromDate: string | null;
  fromDateValue: number | null;
  fromDateWritten: string | null;
  fromDetachedEventId: string | null;
}

const FROM_START: FromColumns = {
  fromSet: false,
  fromEventId: null,
  fromDate: null,
  fromDateValue: null,
  fromDateWritten: null,
  fromDetachedEventId: null,
};

/** Whether a stored row already has every given column's value. */
export function sameColumns<T extends object>(row: T, columns: T): boolean {
  return (Object.keys(columns) as (keyof T)[]).every(
    (column) => row[column] === columns[column],
  );
}

/**
 * The columns for when a grant starts. A start that the request leaves as it
 * was is stored unchanged, even one that the calendar can no longer place,
 * so a save of something else never fails on it or moves it. That includes
 * one whose event is lost, which is sent without an event or a date; sent for
 * any other grant, that is refused, so it can't turn into "from the start".
 */
function fromColumns(
  from: KnowledgeGrantInput["from"],
  before: GrantRow | undefined,
  who: string,
  calendar: StatusCalendar,
  events: Awaited<ReturnType<typeof loadBoundEvents>>,
): FromColumns {
  if (!from) return FROM_START;
  const eventId = from.eventId ?? null;
  const date = from.date?.trim() || null;
  const dateWritten = from.dateWritten?.trim() || null;
  if (before) {
    const stored = momentView(fromOf(before), calendar);
    if (
      stored &&
      stored.eventId === eventId &&
      (eventId !== null ||
        (stored.date === date &&
          (dateWritten === null || stored.dateWritten === dateWritten)))
    ) {
      return {
        fromSet: before.fromSet,
        fromEventId: before.fromEventId,
        fromDate: before.fromDate,
        fromDateValue: before.fromDateValue,
        fromDateWritten: before.fromDateWritten,
        fromDetachedEventId: before.fromDetachedEventId,
      };
    }
  }
  const subject = `what ${who === "All players" ? "all players know" : `${who} knows`}`;
  if (eventId === null && date === null && dateWritten === null) {
    throw new BadRequestException(
      `Choose an event or a date for the start of ${subject}, or leave out "from" when it was known from the start.`,
    );
  }
  const bound = checkBound(
    // An event is sent with its own date, which only tells the client.
    boundInput(
      eventId === null ? { date, dateWritten } : { eventId },
      `The start of ${subject}`,
      calendar,
    ),
    "start",
    subject,
    calendar,
    events,
    before ? fromOf(before) : null,
  );
  const after = {
    eventId: bound?.eventId ?? null,
    date: bound?.date ?? null,
    dateValue: bound?.dateValue ?? null,
    dateWritten: bound?.dateWritten ?? null,
  };
  return {
    fromSet: true,
    fromEventId: after.eventId,
    fromDate: after.date,
    fromDateValue: after.dateValue,
    fromDateWritten: after.dateWritten,
    fromDetachedEventId: keptDetachment(
      calendar,
      before && {
        marker: before.fromDetachedEventId,
        eventId: before.fromEventId,
        date: before.fromDate,
        dateValue: before.fromDateValue,
      },
      after,
    ),
  };
}

/** A request's event or date as checkBound takes it. */
export function boundInput(
  {
    eventId,
    date,
    dateWritten,
  }: {
    eventId?: string | null;
    date?: string | null;
    dateWritten?: string | null;
  },
  which: string,
  calendar: StatusCalendar,
) {
  if (dateWritten != null) return { eventId, dateWritten };
  if (date == null || calendar.mode !== "custom") return { eventId, date };
  const dateValue = date.trim() === "" ? NaN : Number(date);
  if (!Number.isFinite(dateValue)) {
    if (calendar.months) return { dateWritten: date };
    throw new BadRequestException(
      `${which} needs a number as its date, because this world uses a custom calendar.`,
    );
  }
  return { dateValue };
}
