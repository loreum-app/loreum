import { createHash } from "node:crypto";
import {
  ageBetween,
  certainlyOverlap,
  dayAtPosition,
  endsBeforeStart,
  LABEL_PAIRS,
  lifeLabelKind,
  pointAt,
  referenceKey,
  reverseFamily,
  sameLabel,
  spanOf,
  yearsBetween,
  type LabelPair,
  type Moment,
  type WorldCalendar,
} from "@loreum/references";
import type {
  ReferenceSourceModel,
  RelationshipFamily,
  WorldProblemKind,
} from "@loreum/types";
import { inTimelineOrder } from "../entities/entity-statuses";
import {
  dateMoment,
  dateText,
  endOf,
  eraBoundMoment,
  eventMoments,
  standardSpan,
  startOf,
  type EventDates,
  type StatusCalendar,
  type StoredDate,
} from "../timeline/era-calendar";
import { boundMoment, type PeriodMoments } from "../timeline/period-bounds";

/*
 * Checks of a world's data. A false alarm costs more than a
 * missed problem, so a rule keeps quiet whenever a date is unknown or the
 * world itself may explain what it sees: a return from death, a ghost, a
 * title that passes on.
 */

interface CheckedLink {
  entityId: string;
  role: string | null;
}

export interface CheckedEvent extends EventDates {
  id: string;
  name: string;
  eraId: string | null;
  locationId: string | null;
  /** Set on a journey, which arrives at locationId. */
  travelledFromId: string | null;
  entities: readonly CheckedLink[];
}

type BoundEvent = EventDates & { id: string; name: string };

interface CheckedBound extends StoredDate {
  event: BoundEvent | null;
}

export interface CheckedEntity {
  id: string;
  name: string;
  type: string;
  itemTypeId: string | null;
  kind: string | null;
  species: string | null;
  age: string | null;
  region: string | null;
  names: readonly { name: string; start: CheckedBound; end: CheckedBound }[];
  statuses: readonly (CheckedBound & {
    status: string;
    position: number;
    secret: boolean;
  })[];
}

export interface CheckedRelationship {
  id: string;
  sourceEntityId: string;
  targetEntityId: string;
  label: string;
  targetLabel: string | null;
  /** What an author chose for the family tree, whatever the labels say. */
  family: RelationshipFamily | null;
  start: CheckedBound;
  end: CheckedBound;
}

export interface CheckedWorld {
  calendar: StatusCalendar;
  /**
   * Whether the world is known to be written in English. The words that
   * explain an appearance outside a life are, so in other languages one is
   * only a possible problem.
   */
  isEnglish: boolean;
  entities: readonly CheckedEntity[];
  events: readonly CheckedEvent[];
  eras: readonly {
    id: string;
    name: string;
    startDate: number;
    startWritten: string | null;
    endDate: number;
    endWritten: string | null;
  }[];
  /** Scenes set at an event, with their cast. */
  scenes: readonly {
    id: string;
    title: string;
    locationId: string | null;
    eventId: string;
    cast: readonly CheckedLink[];
  }[];
  relationships: readonly CheckedRelationship[];
  lore: readonly { id: string; title: string }[];
  /** Places on one map: the place the map shows, and one pinned on it. */
  pinnedPlaces: readonly (readonly [string, string])[];
}

export interface RecordRef {
  model: ReferenceSourceModel;
  id: string;
}

export interface FoundProblem {
  key: string;
  kind: WorldProblemKind;
  likely: boolean;
  message: string;
  records: RecordRef[];
}

/** A stretch of the timeline, as long as its dates allow. */
interface Span {
  start: number;
  end: number;
}

/** Just under a whole year, so that the next year is later. */
const REST_OF_YEAR = 1 - 1e-6;

/**
 * The latest a date can mean. A whole number is a year, or 1 January in a
 * standard calendar, which people also write for "some time that year". A date
 * in a world's own months says how exact it is.
 */
function latest({ last, written }: Moment, { mode }: StatusCalendar): number {
  const isExact = mode === "custom" && written !== null;
  return Number.isInteger(last) && !isExact ? last + REST_OF_YEAR : last;
}

/** The most whole years between two positions in a world's own months. */
function yearsInMonths(
  months: WorldCalendar,
  from: number,
  to: number,
): number {
  const dayAt = (position: number): Moment => {
    const day = dayAtPosition(months, position);
    return {
      ...pointAt(position),
      written: day && { precision: "day", ...day },
    };
  };
  return yearsBetween(months, dayAt(from), dayAt(to)).years;
}

/**
 * Names the facts a problem rests on. Names are left out unless they are the
 * problem, so renaming a record brings no other dismissed problem back.
 */
export function problemKey(...facts: (string | number | null)[]): string {
  return createHash("sha256")
    .update(JSON.stringify(facts))
    .digest("hex")
    .slice(0, 40);
}

/** Words for events and roles that involve someone without them being there. */
const NOT_THERE =
  /\b(funeral|buri(al|ed|es)|memorial|remember|remembrance|mourn|wake|tomb|grave|crypt|corpse|body|remains|relics?|legacy|legend|ghost|spirit|haunt|vision|dream|prophe|foretold|ancest|descend|mention|anniversary|flashback|conceiv|conception|pregnan|resurrect|rebirth|reborn|statue|inherit|estate|will of|discover|excavat|found dead|impersonat|disguise)/i;

/** Kinds and species for whom death ends nothing. */
const OUTLASTS_DEATH =
  /(undead|ghost|spirit|spectre|specter|wraith|revenant|zombie|lich|vampire|skeleton|deity|god|goddess|immortal|angel|demon|phoenix|undying)/i;

interface LifeEnd {
  span: Span;
  label: string;
  certain: boolean;
}

interface Life {
  birth: LifeEnd | null;
  /** Each until the return that undid it, or null for good. */
  deaths: (LifeEnd & { until: number | null })[];
  /** Born after the only death, which no return explains. */
  bornAfterDeath: LifeEnd | null;
}

/** All problems found, grouped by kind in a fixed order. */
export function checkWorld(world: CheckedWorld): FoundProblem[] {
  return new WorldRules(world).run();
}

class WorldRules {
  private readonly problems: FoundProblem[] = [];
  private readonly entities: ReadonlyMap<string, CheckedEntity>;
  private readonly events: ReadonlyMap<string, CheckedEvent>;
  private readonly lives: ReadonlyMap<string, Life>;

  constructor(private readonly world: CheckedWorld) {
    this.entities = new Map(world.entities.map((e) => [e.id, e]));
    this.events = new Map(world.events.map((e) => [e.id, e]));
    this.lives = new Map(
      world.entities.flatMap((entity) => {
        const life = this.lifeOf(entity);
        return life ? [[entity.id, life] as const] : [];
      }),
    );
  }

  run(): FoundProblem[] {
    this.checkOrder();
    this.checkEras();
    this.checkAppearances();
    this.checkAges();
    this.checkPlaces();
    this.checkRelationships();
    this.checkNames();
    return this.problems;
  }

  private add(
    kind: WorldProblemKind,
    likely: boolean,
    message: string,
    records: RecordRef[],
    facts: (string | number | null)[],
  ): void {
    this.problems.push({
      key: problemKey(kind, ...facts),
      kind,
      likely,
      message,
      records,
    });
  }

  private spanOf(dates: EventDates): Span | null {
    const moments = eventMoments(dates, this.world.calendar);
    return (
      moments && { start: moments.start.first, end: this.latest(moments.end) }
    );
  }

  private latest(moment: Moment): number {
    return latest(moment, this.world.calendar);
  }

  private when({ date, dateValue, dateWritten }: StoredDate): string {
    return (
      dateText({ date, dateValue, dateWritten }, this.world.calendar) ?? ""
    );
  }

  private titled(event: { name: string } & EventDates): string {
    return `“${event.name}” (${this.when(event)})`;
  }

  private nameOf(entityId: string): string {
    return this.entities.get(entityId)?.name ?? "";
  }

  // ── Lives ───────────────────────────────────────────────────────────────

  /**
   * An entity's life from its status changes, or null when one that starts or
   * ends it has no place on the timeline: anything may have happened then.
   * A change made at an event that lasts can fall anywhere in it.
   */
  private lifeOf(entity: CheckedEntity): Life | null {
    const changes = [];
    const rows = inTimelineOrder(entity.statuses, this.world.calendar);
    for (const row of rows) {
      const kind = lifeLabelKind(row.status);
      if (!kind) continue;
      const span = this.spanOf(
        row.event ?? {
          date: row.date ?? "",
          dateValue: row.dateValue,
          dateWritten: row.dateWritten,
          endDate: null,
          endDateValue: null,
          endDateWritten: null,
        },
      );
      if (!span) return null;
      changes.push({ kind, row, span });
    }
    const life: Life = { birth: null, deaths: [], bornAfterDeath: null };
    const isSaidBorn = (status: string) => referenceKey(status) !== "alive";
    // At one position a start with nothing before it is the birth. So is a
    // birth on a day of the month that the death is in.
    if (
      changes[0]?.kind === "end" &&
      changes[1]?.kind === "start" &&
      (changes[0].span.start === changes[1].span.start ||
        (referenceKey(changes[1].row.status) === "born" &&
          changes[1].span.start <= changes[0].span.end))
    ) {
      changes.splice(0, 2, changes[1], changes[0]);
    }
    for (const [index, { kind, row, span }] of changes.entries()) {
      const end: LifeEnd = {
        span,
        label: row.event ? this.titled(row.event) : this.when(row),
        certain: !row.secret && (kind === "end" || isSaidBorn(row.status)),
      };
      const death = life.deaths.at(-1);
      if (kind === "end") {
        if (!death || death.until !== null) {
          life.deaths.push({ ...end, until: null });
        }
      } else if (index === 0) {
        life.birth = end;
      } else if (death && death.until === null) {
        death.until = span.start;
        if (!life.birth && referenceKey(row.status) === "born") {
          life.bornAfterDeath = end;
        }
      }
    }
    return life;
  }

  /** The death that `span` falls after, unless a return undid it by then. */
  private deathBefore(entityId: string, span: Span): LifeEnd | null {
    const life = this.lives.get(entityId);
    return (
      life?.deaths.find(
        ({ span: death, until }) =>
          span.start > death.end && (until === null || span.end < until),
      ) ?? null
    );
  }

  private checkAppearances(): void {
    const before: (() => void)[] = [];
    const after: (() => void)[] = [];
    const check = (
      { entityId, role }: CheckedLink,
      event: CheckedEvent,
      place: { ref: RecordRef; name: string; inPlace: string },
    ) => {
      const entity = this.entities.get(entityId);
      const life = this.lives.get(entityId);
      const span = this.spanOf(event);
      if (!entity || !life || !span) return;
      if (entity.type !== "CHARACTER" && entity.type !== "ORGANIZATION") return;
      if (
        [event.name, place.name, role].some((text) =>
          NOT_THERE.test(text ?? ""),
        )
      ) {
        return;
      }
      const records = [{ model: "Entity" as const, id: entityId }, place.ref];
      const report = (
        kind: "before-birth" | "after-death",
        end: LifeEnd,
        word: string,
      ) =>
        this.add(
          kind,
          this.world.isEnglish && end.certain && entity.type === "CHARACTER",
          `${entity.name} ${place.inPlace}, ${word} ${end.label}.`,
          records,
          [
            entityId,
            place.ref.id,
            span.start,
            span.end,
            end.span.start,
            end.span.end,
          ],
        );
      const { birth } = life;
      if (birth && span.end < birth.span.start) {
        before.push(() => report("before-birth", birth, "before"));
      }
      const death = this.deathBefore(entityId, span);
      const outlasts = [entity.kind, entity.species].some((text) =>
        OUTLASTS_DEATH.test(text ?? ""),
      );
      if (death && !outlasts) {
        after.push(() => report("after-death", death, "after"));
      }
    };
    for (const event of this.world.events) {
      for (const link of event.entities) {
        check(link, event, {
          ref: { model: "TimelineEvent", id: event.id },
          name: event.name,
          inPlace: `takes part in ${this.titled(event)}`,
        });
      }
    }
    for (const scene of this.world.scenes) {
      const event = this.events.get(scene.eventId);
      if (!event) continue;
      for (const link of scene.cast) {
        // The event was reported already.
        if (event.entities.some((e) => e.entityId === link.entityId)) continue;
        check(link, event, {
          ref: { model: "Scene", id: scene.id },
          name: scene.title,
          inPlace: `is in the scene “${scene.title}” (${this.when(event)})`,
        });
      }
    }
    for (const report of [...before, ...after]) report();
  }

  // ── Order and eras ──────────────────────────────────────────────────────

  private checkOrder(): void {
    for (const event of this.world.events) {
      const start = dateMoment(startOf(event), this.world.calendar);
      const end = dateMoment(endOf(event), this.world.calendar);
      if (!start || !end || !endsBeforeStart(start, end)) continue;
      const until = this.when(endOf(event));
      this.add(
        "ends-before-start",
        true,
        `“${event.name}” ends (${until}) before it starts (${this.when(event)}).`,
        [{ model: "TimelineEvent", id: event.id }],
        [event.id, start.first, end.last],
      );
    }
    for (const era of this.world.eras) {
      if (era.endDate >= era.startDate) continue;
      this.add(
        "ends-before-start",
        true,
        `The era “${era.name}” ends before it starts.`,
        [],
        [era.id, era.startDate, era.endDate],
      );
    }
    for (const entity of this.world.entities) {
      const record = { model: "Entity" as const, id: entity.id };
      const late = this.lives.get(entity.id)?.bornAfterDeath;
      if (late) {
        const death = this.lives.get(entity.id)!.deaths[0]!;
        this.add(
          "ends-before-start",
          true,
          `${entity.name} is born at ${late.label}, after dying at ${death.label}.`,
          [record],
          [entity.id, late.span.start, death.span.end],
        );
      }
      for (const { name, start, end } of entity.names) {
        this.checkPeriod(
          start,
          end,
          `The time ${entity.name} goes by “${name}”`,
          [record],
          [entity.id, "name"],
        );
      }
    }
    for (const relation of this.world.relationships) {
      const { sourceEntityId: source, targetEntityId: target } = relation;
      this.checkPeriod(
        relation.start,
        relation.end,
        `The relationship “${this.nameOf(source)}: ${relation.label} ${this.nameOf(target)}”`,
        [source, target].map((id) => ({ model: "Entity" as const, id })),
        [relation.id],
      );
    }
  }

  private checkPeriod(
    start: CheckedBound,
    end: CheckedBound,
    subject: string,
    records: RecordRef[],
    facts: string[],
  ): void {
    const period = this.periodOf(start, end);
    if (!period?.start || !period.end) return;
    if (!endsBeforeStart(period.start, period.end)) return;
    this.add(
      "ends-before-start",
      true,
      `${subject} ends before it starts.`,
      records,
      [...facts, period.start.first, period.end.last],
    );
  }

  /** Null when an end can't be placed on the timeline. */
  private periodOf(
    start: CheckedBound,
    end: CheckedBound,
  ): PeriodMoments | null {
    const at = (bound: CheckedBound, side: "start" | "end") =>
      boundMoment(
        { ...bound, detachedEventId: null },
        side,
        this.world.calendar,
      );
    const [from, to] = [at(start, "start"), at(end, "end")];
    return from === undefined || to === undefined
      ? null
      : { start: from, end: to };
  }

  /** The last day an era can mean: the end of the month it ends in. */
  private endOfEra(era: CheckedWorld["eras"][number]): number {
    const { calendar } = this.world;
    const end = eraBoundMoment(era.endDate, era.endWritten, calendar);
    if (!end.written) return this.latest(end);
    return calendar.months
      ? spanOf(calendar.months, end.written).last
      : standardSpan(end.written).last;
  }

  private checkEras(): void {
    const eras = new Map(this.world.eras.map((era) => [era.id, era]));
    for (const event of this.world.events) {
      const era = eras.get(event.eraId ?? "");
      const span = this.spanOf(event);
      if (!era || !span || era.endDate < era.startDate) continue;
      const isInside =
        span.end >= era.startDate && span.start <= this.endOfEra(era);
      if (isInside) continue;
      this.add(
        "outside-era",
        true,
        `${this.titled(event)} is outside its era, “${era.name}”.`,
        [{ model: "TimelineEvent", id: event.id }],
        [event.id, era.id, span.start, span.end, era.startDate, era.endDate],
      );
    }
  }

  // ── Ages ────────────────────────────────────────────────────────────────

  private checkAges(): void {
    for (const entity of this.world.entities) {
      if (entity.type !== "CHARACTER") continue;
      const age = /^\s*(\d{1,6})(\s+years?(\s+old)?)?\s*$/i.exec(
        entity.age ?? "",
      )?.[1];
      const life = this.lives.get(entity.id);
      const death = life?.deaths.at(-1);
      if (!age || !life?.birth || !death || death.until !== null) continue;
      const { birth } = life;
      const { mode, months } = this.world.calendar;
      const lived = months
        ? yearsInMonths(months, birth.span.start, death.span.end)
        : ageBetween(birth.span.start, death.span.end, mode);
      // The birthday in the last year can be on either side of the death.
      if (Number(age) <= lived + 1) continue;
      this.add(
        "age",
        birth.certain && death.certain,
        `${entity.name} is given the age ${Number(age)}, but lived for ${lived} ${lived === 1 ? "year" : "years"}, from ${birth.label} to ${death.label}.`,
        [{ model: "Entity", id: entity.id }],
        [entity.id, Number(age), birth.span.start, death.span.end],
      );
    }
    const told = new Set<string>();
    for (const relation of this.world.relationships) {
      const role = roleIn(relation);
      if (role?.pair !== PARENT) continue;
      const { senior: parent, junior: child } = role;
      const parentBirth = this.lives.get(parent)?.birth;
      const childBirth = this.lives.get(child)?.birth;
      if (!parentBirth || !childBirth || told.has(`${parent} ${child}`)) {
        continue;
      }
      if (parentBirth.span.start <= childBirth.span.end) continue;
      told.add(`${parent} ${child}`);
      this.add(
        "age",
        parentBirth.certain && childBirth.certain,
        `${this.nameOf(parent)} is a parent of ${this.nameOf(child)}, but was born later: ${parentBirth.label}, after ${childBirth.label}.`,
        [parent, child].map((id) => ({ model: "Entity" as const, id })),
        [parent, child, parentBirth.span.start, childBirth.span.end],
      );
    }
  }

  // ── Places ──────────────────────────────────────────────────────────────

  private checkPlaces(): void {
    const isOnePlace = this.placeGroups();
    const byCharacter = new Map<string, Visit[]>();
    for (const event of this.world.events) {
      const moments = eventMoments(event, this.world.calendar);
      if (!moments || event.locationId === null) continue;
      const { start, end } = moments;
      const at = { start: start.first, end: end.last };
      for (const { entityId } of event.entities) {
        if (this.entities.get(entityId)?.type !== "CHARACTER") continue;
        const visits = byCharacter.get(entityId);
        const visit = { event, at, latestStart: this.latest(start), end };
        if (visits) visits.push(visit);
        else byCharacter.set(entityId, [visit]);
      }
    }
    for (const [entityId, visits] of byCharacter) {
      visits.sort((a, b) => a.at.start - b.at.start);
      const journeys = visits.filter((v) => v.event.travelledFromId !== null);
      for (const [index, first] of journeys.entries()) {
        const next = journeys[index + 1];
        // Both ends as unfavorable to a clash as their dates allow.
        if (next && next.latestStart < first.end.first) {
          // The second can be a stage of the first.
          const isNested = next.at.end <= first.at.end;
          this.addClash(entityId, first, next, !isNested);
        }
      }
      const moments = visits.filter(
        ({ event, at }) =>
          event.travelledFromId === null &&
          at.start === at.end &&
          !Number.isInteger(at.start),
      );
      for (const [index, first] of moments.entries()) {
        const next = moments[index + 1];
        if (
          next &&
          next.at.start === first.at.start &&
          !isOnePlace(first.event.locationId!, next.event.locationId!)
        ) {
          this.addClash(entityId, first, next, false);
        }
      }
    }
  }

  private addClash(
    entityId: string,
    first: Visit,
    second: Visit,
    likely: boolean,
  ): void {
    const areJourneys = first.event.travelledFromId !== null;
    const name = this.nameOf(entityId);
    const titles = `${this.titled(first.event)} and ${this.titled(second.event)}`;
    this.add(
      "two-places",
      likely,
      areJourneys
        ? `${name} is on two journeys at once: ${titles}.`
        : `${name} is in two places at the same time: ${[first, second]
            .map(
              ({ event }) =>
                `${this.titled(event)} at ${this.nameOf(event.locationId!)}`,
            )
            .join(" and ")}.`,
      [
        { model: "Entity", id: entityId },
        { model: "TimelineEvent", id: first.event.id },
        { model: "TimelineEvent", id: second.event.id },
      ],
      [
        entityId,
        ...[first, second].flatMap(({ event, at }) => [
          event.id,
          event.locationId,
          at.start,
          at.end,
        ]),
      ],
    );
  }

  /**
   * Whether two places may be one: a room and its house, a city and its
   * country. Anything the world says that ties them together counts.
   */
  private placeGroups(): (a: string, b: string) => boolean {
    const parent = new Map<string, string>();
    const rootOf = (id: string): string => {
      const next = parent.get(id);
      if (next === undefined) return id;
      const root = rootOf(next);
      parent.set(id, root);
      return root;
    };
    const join = (a: string, b: string) => {
      const [x, y] = [rootOf(a), rootOf(b)];
      if (x !== y) parent.set(x, y);
    };
    const places = this.world.entities.filter((e) => e.type === "LOCATION");
    const ids = new Set(places.map(({ id }) => id));
    for (const { sourceEntityId, targetEntityId } of this.world.relationships) {
      if (ids.has(sourceEntityId) && ids.has(targetEntityId)) {
        join(sourceEntityId, targetEntityId);
      }
    }
    for (const [place, pinned] of this.world.pinnedPlaces) join(place, pinned);
    const byName = new Map(places.map((p) => [plainName(p.name), p.id]));
    for (const { id, region } of places) {
      if (!region) continue;
      const key = plainName(region);
      // Two places of one region are close enough for one day.
      join(id, byName.get(key) ?? `region ${key}`);
    }
    return (a, b) => rootOf(a) === rootOf(b);
  }

  // ── Relationships ───────────────────────────────────────────────────────

  private checkRelationships(): void {
    const byPair = new Map<string, Told[]>();
    for (const relation of this.world.relationships) {
      const role = roleIn(relation);
      if (!role) continue;
      const { sourceEntityId: source, targetEntityId: target } = relation;
      const pair = [source, target].sort().join(" ");
      const told = byPair.get(pair);
      if (told) told.push({ relation, role });
      else byPair.set(pair, [{ relation, role }]);
      this.checkBondAfterDeath(relation, role);
    }
    for (const told of byPair.values()) {
      const family = told.filter(({ role }) => FAMILY.has(role.pair));
      const [first] = family;
      const other = family.find(({ role }) => !isSameRole(role, first!.role));
      if (first && other) {
        const isSure = ![first, other].some(({ role }) => role.pair === UNCLE);
        this.addDisagreement(first, other, isSure);
      }
      for (const [index, one] of told.entries()) {
        const against = told
          .slice(index + 1)
          .find(
            ({ relation, role }) =>
              RANKS.has(role.pair) &&
              role.pair === one.role.pair &&
              role.senior !== one.role.senior &&
              this.areAtOnce(relation, one.relation),
          );
        if (against) this.addDisagreement(one, against, false);
      }
    }
  }

  private areAtOnce(a: CheckedRelationship, b: CheckedRelationship): boolean {
    const [x, y] = [a, b].map(({ start, end }) => this.periodOf(start, end));
    return !!x && !!y && certainlyOverlap(x, y);
  }

  private addDisagreement(one: Told, two: Told, likely: boolean): void {
    const say = ({
      relation: { sourceEntityId, label, targetEntityId },
    }: Told) =>
      `“${this.nameOf(sourceEntityId)}: ${label} ${this.nameOf(targetEntityId)}”`;
    const { sourceEntityId, targetEntityId } = one.relation;
    this.add(
      "relationships",
      likely,
      `${say(one)} and ${say(two)} contradict each other.`,
      [sourceEntityId, targetEntityId].map((id) => ({ model: "Entity", id })),
      [one, two].flatMap(({ relation, role }) => [
        relation.id,
        role.pair.source.neutral,
        role.senior,
      ]),
    );
  }

  private checkBondAfterDeath(
    { id, label, start, end, ...ends }: CheckedRelationship,
    { pair }: Role,
  ): void {
    if (FAMILY.has(pair) || pair === HALF_SIBLING) return;
    const from = this.periodOf(start, end)?.start;
    if (!from) return;
    const { sourceEntityId: source, targetEntityId: target } = ends;
    for (const entityId of [source, target]) {
      if (this.entities.get(entityId)?.type !== "CHARACTER") continue;
      const death = this.deathBefore(entityId, {
        start: from.first,
        end: from.last,
      });
      if (!death) continue;
      this.add(
        "relationships",
        false,
        `“${this.nameOf(source)}: ${label} ${this.nameOf(target)}” starts after ${this.nameOf(entityId)} died at ${death.label}.`,
        [source, target].map((ref) => ({ model: "Entity", id: ref })),
        [id, entityId, from.first, death.span.end],
      );
      return;
    }
  }

  // ── Names ───────────────────────────────────────────────────────────────

  private checkNames(): void {
    const always: PeriodMoments = { start: null, end: null };
    const uses = new Map<string, NameUse[]>();
    const use = (
      group: string,
      name: string,
      ref: RecordRef,
      period: PeriodMoments | null,
      { from = null, until = null }: Partial<NameUse> = {},
    ) => {
      if (!period) return;
      const key = `${group}\n${referenceKey(name)}`;
      const list = uses.get(key);
      if (!list) uses.set(key, [{ name, ref, period, from, until }]);
      else if (list.every((u) => u.ref.id !== ref.id)) {
        list.push({ name, ref, period, from, until });
      }
    };
    for (const entity of this.world.entities) {
      const group = `${entity.type} ${entity.itemTypeId ?? ""}`;
      const ref = { model: "Entity" as const, id: entity.id };
      use(group, entity.name, ref, always);
      for (const { name, start, end } of entity.names) {
        use(group, name, ref, this.periodOf(start, end), {
          from: start.event?.id ?? null,
          until: end.event?.id ?? null,
        });
      }
    }
    for (const { id, title } of this.world.lore) {
      use("lore", title, { model: "LoreArticle", id }, always);
    }
    for (const event of this.world.events) {
      // The same feast can be held every year.
      const moments = eventMoments(event, this.world.calendar);
      const at = moments?.start.first ?? event.date;
      const ref = { model: "TimelineEvent" as const, id: event.id };
      use(`event ${at}`, event.name, ref, always);
    }
    for (const [key, list] of uses) {
      const shared = list.filter((one) =>
        list.some(
          (two) =>
            one !== two &&
            !isHandedOver(one, two) &&
            certainlyOverlap(one.period, two.period),
        ),
      );
      if (shared.length < 2) continue;
      this.add(
        "shared-name",
        false,
        `${shared.length} records go by the name “${shared[0]!.name}”.`,
        shared.map(({ ref }) => ref),
        [key, ...shared.map(({ ref }) => ref.id).sort()],
      );
    }
  }
}

/** An event that a character is at. */
interface Visit {
  event: CheckedEvent;
  at: Span;
  /** The latest it can start. */
  latestStart: number;
  end: Moment;
}

/** A name that a record goes by for a time. */
interface NameUse {
  name: string;
  ref: RecordRef;
  period: PeriodMoments;
  /** The events it starts and ends at. */
  from: string | null;
  until: string | null;
}

/** Whether a name passes on at an event, which may last a while. */
function isHandedOver(one: NameUse, two: NameUse): boolean {
  return (
    (one.until !== null && one.until === two.from) ||
    (two.until !== null && two.until === one.from)
  );
}

function plainName(name: string): string {
  return referenceKey(name).replace(/^the /, "");
}

// ── What a relationship says ─────────────────────────────────────────────

interface Role {
  pair: LabelPair;
  /** The parent, master, or ruler. In an equal pair, neither. */
  senior: string;
  junior: string;
}

interface Told {
  relation: CheckedRelationship;
  role: Role;
}

const pairOf = (label: string): LabelPair =>
  LABEL_PAIRS.find(({ source }) => source.neutral === label)!;
const PARENT = pairOf("Parent of");
const UNCLE = pairOf("Aunt or uncle of");
const SIBLING = pairOf("Sibling of");
/** For life too, but a half-brother is also called a brother. */
const HALF_SIBLING = pairOf("Half-sibling of");
/** Two people have one of these to each other, for life. */
const FAMILY: ReadonlySet<LabelPair> = new Set([
  PARENT,
  pairOf("Grandparent of"),
  UNCLE,
  SIBLING,
]);
/** One of the two is above the other, for a time. */
const RANKS: ReadonlySet<LabelPair> = new Set(
  ["Master of", "Mentor of", "Leader of", "Ruler of"].map(pairOf),
);

/**
 * What a relationship says: the family meaning its author chose, or else its
 * labels. Null when neither is in the shared table.
 */
function roleIn(relation: CheckedRelationship): Role | null {
  const { family, sourceEntityId: source, targetEntityId: target } = relation;
  const fromLabels = roleInLabels(relation);
  if (family === null) return fromLabels;
  // The choice replaces a family word, such as "Father of" for a priest. A
  // word like "Mentor of" can hold beside it.
  const beside = fromLabels?.pair.family === undefined ? fromLabels : null;
  if (family === "none") return beside;
  const roles = LABEL_PAIRS.flatMap((pair): Role[] => {
    if (pair.family === undefined) return [];
    if (pair.family === family) {
      return [{ pair, senior: source, junior: target }];
    }
    return reverseFamily(pair.family) === family
      ? [{ pair, senior: target, junior: source }]
      : [];
  });
  // The label's own word is more exact: "Half-brother of" is a sibling too.
  return (
    roles.find(({ pair }) => pair === fromLabels?.pair) ?? roles[0] ?? beside
  );
}

/** What the labels say, or null for words outside the shared table. */
function roleInLabels({
  sourceEntityId: source,
  targetEntityId: target,
  label,
  targetLabel,
}: CheckedRelationship): Role | null {
  const says = (words: LabelPair["source"], text: string | null) =>
    text !== null && Object.values(words).some((word) => sameLabel(word, text));
  for (const pair of LABEL_PAIRS) {
    if (says(pair.source, label)) {
      return { pair, senior: source, junior: target };
    }
    if (says(pair.target, label)) {
      return { pair, senior: target, junior: source };
    }
  }
  return (
    LABEL_PAIRS.flatMap((pair) =>
      says(pair.target, targetLabel)
        ? [{ pair, senior: source, junior: target }]
        : says(pair.source, targetLabel)
          ? [{ pair, senior: target, junior: source }]
          : [],
    )[0] ?? null
  );
}

function isSameRole(a: Role, b: Role): boolean {
  return a.pair === b.pair && (a.pair === SIBLING || a.senior === b.senior);
}
