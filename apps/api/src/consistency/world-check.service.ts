import { ConflictException, Injectable } from "@nestjs/common";
import type { WorldCheckResult, WorldProblem } from "@loreum/types";
import type { EntityNameRow } from "../entities/entity-names";
import { entityNamesInclude } from "../entities/entity-names";
import {
  entityStatusesInclude,
  loadStatusCalendar,
} from "../entities/entity-statuses";
import { withSpeciesNames } from "../entities/species-link";
import { PrismaService } from "../prisma/prisma.service";
import { ReferencesService } from "../references/references.service";
import { sortChronologically } from "../timeline/era-calendar";
import { boundEventSelect } from "../timeline/period-bounds";
import { Visibility } from "../world-access/visibility";
import { DismissalsService } from "./dismissals.service";
import { isEnglish } from "./english";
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
   * The worlds being checked now. Each process keeps its own list, so while a
   * deploy switches releases a world can be checked once on each.
   */
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly references: ReferencesService,
    private readonly dismissals: DismissalsService,
  ) {}

  /** Refuses with 409 while another check of the same world runs. */
  async check(projectId: string): Promise<WorldCheckResult> {
    if (this.running.has(projectId)) {
      throw new ConflictException(
        "This world is being checked already. Try again in a moment.",
      );
    }
    this.running.add(projectId);
    try {
      return await this.run(projectId);
    } finally {
      this.running.delete(projectId);
    }
  }

  private async run(projectId: string): Promise<WorldCheckResult> {
    const [world, deadLinks] = await Promise.all([
      this.load(projectId),
      this.deadLinks(projectId),
    ]);
    const found = checkWorld(world);
    const dismissed = await this.dismissals.among(projectId, [
      ...found.map(({ key }) => key),
      ...deadLinks.map(({ key }) => key),
    ]);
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
