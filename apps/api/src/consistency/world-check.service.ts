import { Injectable } from "@nestjs/common";
import type { WorldCheckResult, WorldProblem } from "@loreum/types";
import { clientGone } from "../common/utils/until-client-leaves";
import type { EntityNameRow } from "../entities/entity-names";
import { entityNamesInclude } from "../entities/entity-names";
import {
  entityStatusesInclude,
  loadStatusCalendar,
} from "../entities/entity-statuses";
import { withSpeciesNames } from "../entities/species-link";
import { PrismaService } from "../prisma/prisma.service";
import { ReferencesService } from "../references/references.service";
import {
  UnlinkedNamesService,
  type Asker,
  type HiddenInEvent,
} from "../references/unlinked-names.service";
import { sortChronologically } from "../timeline/era-calendar";
import { boundEventSelect } from "../timeline/period-bounds";
import { Visibility } from "../world-access/visibility";
import { DismissalsService } from "./dismissals.service";
import { isEnglish } from "./english";
import { SharedRuns } from "./shared-runs";
import {
  checkWorld,
  problemKey,
  type CheckedWorld,
  type FoundProblem,
} from "./world-rules";

/** The most problems one answer lists. */
const MAX_PROBLEMS = 500;

type RowBounds = Pick<
  EntityNameRow,
  | "startEvent"
  | "startDate"
  | "startDateValue"
  | "startDateWritten"
  | "endEvent"
  | "endDate"
  | "endDateValue"
  | "endDateWritten"
>;

/** Looks for mistakes in a world's data. Only reads. */
@Injectable()
export class WorldCheckService {
  /**
   * One check of a world runs at a time. Each process keeps its own list, so
   * while a deploy switches releases a world can be checked once on each.
   */
  private readonly checks = new SharedRuns<WorldCheckResult>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferencesService,
    private readonly names: UnlinkedNamesService,
    private readonly dismissals: DismissalsService,
  ) {}

  /**
   * Every author gets the same answer, so requests share a check. It ends
   * early once each `signal` of theirs has fired. The search for hidden names
   * takes the turn of the author who asked first.
   */
  check(
    projectId: string,
    { userId, signal }: Asker,
  ): Promise<WorldCheckResult> {
    return this.checks.join(
      projectId,
      (unwanted) => this.run(projectId, { userId, signal: unwanted }),
      signal,
    );
  }

  private async run(
    projectId: string,
    asker: Asker & { signal: AbortSignal },
  ): Promise<WorldCheckResult> {
    const endIfUnwanted = () => {
      if (asker.signal.aborted) throw clientGone();
    };
    const reads = [
      this.load(projectId),
      this.deadLinks(projectId),
      this.names.hiddenInEvents(projectId, asker),
    ] as const;
    // When one fails, the next check still has to wait for the search for
    // names, whose turn it would otherwise find taken.
    await Promise.allSettled(reads);
    const [world, deadLinks, hiddenInEvents] = await Promise.all(reads);
    endIfUnwanted();
    const found = [
      ...checkWorld(world),
      ...hiddenNameProblems(world.events, hiddenInEvents ?? []),
    ];
    const dismissed = await this.dismissals.among(projectId, [
      ...found.map(({ key }) => key),
      ...deadLinks.map(({ key }) => key),
    ]);
    endIfUnwanted();
    // Dismissed problems never take the place of one still to look at.
    const all = [...found, ...deadLinks];
    const listed = [
      ...all.filter(({ key }) => !dismissed.has(key)),
      ...all.filter(({ key }) => dismissed.has(key)),
    ].slice(0, MAX_PROBLEMS);
    const labeled = await this.withRecords(listed);
    return {
      problems: labeled.map((problem) => ({
        ...problem,
        dismissed: dismissed.has(problem.key),
      })),
      entityCount: world.entities.length,
      eventCount: world.events.length,
      cutShort: all.length > MAX_PROBLEMS,
      unchecked: hiddenInEvents ? [] : ["names-hidden"],
    };
  }

  private async withRecords(
    problems: (FoundProblem | Omit<WorldProblem, "dismissed">)[],
  ): Promise<Omit<WorldProblem, "dismissed">[]> {
    const sources = await this.references.sourcesOf(
      problems.flatMap(({ records }) => records),
    );
    return problems.map((problem) => ({
      ...problem,
      records: problem.records.flatMap(
        ({ model, id }) => sources.get(`${model}:${id}`) ?? [],
      ),
    }));
  }

  /** Links in texts that name no record, or several. */
  private async deadLinks(
    projectId: string,
  ): Promise<Omit<WorldProblem, "dismissed">[]> {
    const unresolved = await this.references.unresolved(projectId);
    return unresolved.flatMap(({ source, references }) => {
      const byTarget = new Map(references.map((ref) => [ref.target, ref]));
      return [...byTarget.values()].map((ref) => {
        const [suggestion] = ref.suggestions;
        const names = ref.candidates.map(({ name }) => `“${name}”`);
        return {
          key: problemKey("dead-link", source.model, source.id, ref.target),
          kind: "dead-link" as const,
          likely: false,
          message:
            ref.status === "ambiguous"
              ? `The link “${ref.target}” in ${source.title} fits more than one record: ${names.join(", ")}.`
              : `The link “${ref.target}” in ${source.title} leads to no record.${suggestion ? ` Did you mean “${suggestion.name}”?` : ""}`,
          records: [source],
        };
      });
    });
  }

  private async load(projectId: string): Promise<CheckedWorld> {
    const [
      calendar,
      entityRows,
      events,
      eras,
      scenes,
      relationships,
      lore,
      placements,
    ] = await Promise.all([
      loadStatusCalendar(this.prisma, projectId),
      this.prisma.entity.findMany({
        where: { projectId },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: {
          id: true,
          name: true,
          type: true,
          kind: true,
          summary: true,
          names: entityNamesInclude,
          statuses: entityStatusesInclude,
          character: {
            select: { species: true, age: true, customFields: true },
          },
          location: { select: { region: true } },
          item: { select: { itemTypeId: true } },
        },
      }),
      this.prisma.timelineEvent.findMany({
        where: { projectId },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          ...boundEventSelect,
          sortOrder: true,
          eraId: true,
          locationId: true,
          travelledFromId: true,
          entities: {
            orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
            select: { entityId: true, role: true },
          },
        },
      }),
      this.prisma.era.findMany({
        where: { projectId },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: {
          id: true,
          name: true,
          startDate: true,
          startWritten: true,
          endDate: true,
          endWritten: true,
        },
      }),
      this.prisma.scene.findMany({
        where: { projectId, timelineEventId: { not: null } },
        orderBy: [
          { chapterId: "asc" },
          { sequenceNumber: "asc" },
          { id: "asc" },
        ],
        select: {
          id: true,
          title: true,
          sequenceNumber: true,
          locationId: true,
          timelineEventId: true,
          characters: {
            orderBy: [{ entity: { name: "asc" } }, { entityId: "asc" }],
            select: { entityId: true, role: true },
          },
        },
      }),
      this.prisma.relationship.findMany({
        where: { projectId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        include: {
          startEvent: { select: boundEventSelect },
          endEvent: { select: boundEventSelect },
        },
      }),
      this.prisma.loreArticle.findMany({
        where: { projectId },
        orderBy: [{ title: "asc" }, { id: "asc" }],
        select: { id: true, title: true },
      }),
      this.prisma.mapPlacement.findMany({
        where: { projectId, map: { locationId: { not: null } } },
        select: { entityId: true, map: { select: { locationId: true } } },
      }),
    ]);
    const entities = await withSpeciesNames(
      this.prisma,
      projectId,
      entityRows,
      Visibility.all(),
    );
    return {
      calendar,
      isEnglish: isEnglish([
        ...entities.flatMap(({ name, summary }) => [name, summary]),
        ...events.map(({ name }) => name),
        ...lore.map(({ title }) => title),
      ]),
      eras,
      lore,
      entities: entities.map(
        ({ names, character, location, item, ...entity }) => ({
          ...entity,
          species: character?.species ?? null,
          age: character?.age ?? null,
          region: location?.region ?? null,
          itemTypeId: item?.itemTypeId ?? null,
          names: names.map((row) => ({ name: row.name, ...boundsOf(row) })),
        }),
      ),
      events: sortChronologically(events, calendar),
      scenes: scenes.map(
        ({ title, sequenceNumber, timelineEventId, characters, ...scene }) => ({
          ...scene,
          title: title ?? `Scene ${sequenceNumber}`,
          eventId: timelineEventId!,
          cast: characters,
        }),
      ),
      relationships: relationships.map((row) => ({ ...row, ...boundsOf(row) })),
      pinnedPlaces: placements.map(
        ({ entityId, map }) => [map.locationId!, entityId] as const,
      ),
    };
  }
}

/** In the order of the timeline. */
function hiddenNameProblems(
  events: CheckedWorld["events"],
  found: readonly HiddenInEvent[],
): FoundProblem[] {
  const byEvent = new Map<string, HiddenInEvent[]>();
  for (const each of found) {
    const ofEvent = byEvent.get(each.event.id);
    if (ofEvent) ofEvent.push(each);
    else byEvent.set(each.event.id, [each]);
  }
  return events.flatMap(({ id }) =>
    (byEvent.get(id) ?? [])
      .sort((a, b) => a.record.name.localeCompare(b.record.name))
      .map(({ event, record, inTitle, inDescription }) => {
        let words = ["description", inDescription ? "names" : "links to"];
        if (inTitle) {
          words = inDescription
            ? ["title and description", "name"]
            : ["title", "names"];
        }
        const [where, verb] = words;
        return {
          key: problemKey("names-hidden", id, record.model, record.id),
          kind: "names-hidden" as const,
          likely: false,
          message: `The ${where} of “${event.name}” ${verb} “${record.name}”, which is hidden from readers.`,
          records: [
            { model: event.model, id },
            { model: record.model, id: record.id },
          ],
        };
      }),
  );
}

function boundsOf(row: RowBounds) {
  return {
    start: {
      event: row.startEvent,
      date: row.startDate,
      dateValue: row.startDateValue,
      dateWritten: row.startDateWritten,
    },
    end: {
      event: row.endEvent,
      date: row.endDate,
      dateValue: row.endDateValue,
      dateWritten: row.endDateWritten,
    },
  };
}
