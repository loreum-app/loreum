import { Injectable } from "@nestjs/common";
import {
  familyMeaning,
  familyUnsettled,
  labelsKey,
  lifeLabelKind,
} from "@loreum/references";
import type { FamilyPerson, FamilyTie, FamilyTreePayload } from "@loreum/types";
import type { Project } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { EntityImageUrls } from "../images/entity-image-urls";
import { lifeOf, lifeView } from "../entities/entity-life";
import {
  entityStatusesInclude,
  statusDate,
  statusMoment,
  type EntityStatusRow,
} from "../entities/entity-statuses";
import { secretRowsWhere } from "../entities/shown-secrets";
import { hides, showAsOf, shownRelationships } from "../projects/story-cutoff";
import {
  relationshipCore,
  relationshipCoreSelect,
  relationshipEntityIds,
} from "../relationships/relationship-view";
import {
  dateText,
  statusCalendarOf,
  type StatusCalendar,
} from "../timeline/era-calendar";
import type { Visibility } from "../world-access/visibility";

/** When a person's life starts and ends, as the world writes dates. */
function lifeDates(
  statuses: readonly EntityStatusRow[],
  calendar: StatusCalendar,
): Pick<FamilyPerson, "born" | "died" | "bornAt"> {
  const life = lifeOf(statuses, calendar);
  const { start, endDate } = lifeView(life);
  const birth = statuses.find(
    (row) =>
      start !== null &&
      lifeLabelKind(row.status) === "start" &&
      statusMoment(row, calendar)?.first === start,
  );
  return {
    born: birth ? dateText(statusDate(birth), calendar) : null,
    died: endDate,
    bornAt: start,
  };
}

@Injectable()
export class FamilyTreeService {
  constructor(
    private prisma: PrismaService,
    private imageUrls: EntityImageUrls,
  ) {}

  /**
   * The family relationships the reader may see, and the characters they
   * connect. A character is in the answer only for a tie that is, so the
   * answer is the same as if what the reader may not see didn't exist.
   */
  async build(
    project: Project,
    reader: Visibility,
  ): Promise<FamilyTreePayload> {
    const calendar = statusCalendarOf(project);
    const { hidden } = reader;
    // One snapshot, so every tie's two people are in the answer.
    const { ties, rows, unsettledLabels } = await this.prisma.$transaction(
      async (tx) => {
        const relationships = await tx.relationship.findMany({
          where: {
            projectId: project.id,
            kind: "general",
            sourceEntity: { type: "CHARACTER" },
            targetEntity: { type: "CHARACTER" },
          },
          orderBy: { id: "asc" },
          select: {
            ...relationshipCoreSelect,
            sourceEntity: { select: { type: true } },
            targetEntity: { select: { type: true } },
          },
        });
        const shown = shownRelationships(relationships, hidden).filter(
          (row) =>
            !reader.hides(row.id) &&
            !hides(hidden, "entities", row.sourceEntityId) &&
            !hides(hidden, "entities", row.targetEntityId),
        );
        const family = shown.flatMap((row): FamilyTie[] => {
          const meaning = familyMeaning(row);
          if (meaning === null) return [];
          const core = relationshipCore(row, calendar, new Map());
          return [
            {
              id: row.id,
              sourceEntityId: row.sourceEntityId,
              targetEntityId: row.targetEntityId,
              family: meaning,
              label: core.label,
              targetLabel: core.targetLabel,
              start: core.start,
              end: core.end,
              period: core.period,
              secret: core.secret,
            },
          ];
        });
        const people = await tx.entity.findMany({
          where: {
            projectId: project.id,
            id: { in: relationshipEntityIds(family) },
          },
          orderBy: [{ name: "asc" }, { id: "asc" }],
          select: {
            id: true,
            slug: true,
            name: true,
            imageUrl: true,
            secret: true,
            character: { select: { gender: true } },
            statuses: {
              ...entityStatusesInclude,
              where: secretRowsWhere(reader.shownSecrets),
            },
          },
        });
        const unsettled = new Set(shown.filter(familyUnsettled).map(labelsKey));
        return {
          ties: family,
          rows: people,
          unsettledLabels: unsettled.size,
        };
      },
      { isolationLevel: "RepeatableRead" },
    );

    const people = rows.map(({ statuses, character, ...row }) => ({
      ...row,
      imageCrop: null,
      gender: character?.gender ?? null,
      ...lifeDates(
        statuses.filter((status) => !hides(hidden, "statuses", status.id)),
        calendar,
      ),
    }));
    const named = showAsOf(hidden, await this.imageUrls.resolve(people));
    return {
      // By the name the reader sees; the stored name could be a later one.
      people: named.sort(
        (a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1),
      ),
      ties,
      // It counts labels of relationships that aren't in the tree.
      ...(!reader.restricted && { unsettledLabels }),
    };
  }
}
