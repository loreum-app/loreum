/**
 * Fills the seeded Star Wars world with generated characters, locations,
 * organizations, and relationships, for tuning the relationship galaxy's
 * large-world thresholds. Runs only against a database whose name ends in
 * "_galaxy", and never with NODE_ENV=production.
 *
 *   pnpm --filter api exec tsx scripts/galaxy-stress-world.ts \
 *     --seed 7 --characters 500 --locations 180 --organizations 90
 *
 * Rows are written directly with createMany, so the API's checks don't run:
 * the planner keeps memberships from overlapping (the API would answer 409)
 * and keeps periods inside lives and the timeline. Lives are status changes
 * with a kept date and no event. No history entries are written, which is
 * acceptable only because the database is a throwaway copy.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { type EntityType, PrismaClient } from "../generated/prisma/client";
import {
  assertGalaxyStressDatabase,
  planStressWorld,
} from "../src/maintenance/galaxy-stress";
import { slugify } from "../src/common/utils/slug";
import { statusCalendarOf } from "../src/entities/entity-statuses";
import {
  customDateLabel,
  eraYearToMs,
  eventExtent,
  formatIsoDate,
} from "../src/timeline/era-calendar";

const PROJECT_SLUG = "star-wars";

const LIFE_LABELS: Record<EntityType, { start: string; end: string }> = {
  CHARACTER: { start: "Born", end: "Deceased" },
  LOCATION: { start: "Built", end: "Destroyed" },
  ORGANIZATION: { start: "Founded", end: "Dissolved" },
  ITEM: { start: "Created", end: "Destroyed" },
};

function readArgs(argv: string[]) {
  const value = (flag: string): number => {
    const index = argv.indexOf(flag);
    const parsed = index === -1 ? NaN : Number(argv[index + 1]);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new Error(
        `${flag} needs a whole number. Usage: --seed 7 --characters 500 --locations 180 --organizations 90`,
      );
    }
    return parsed;
  };
  return {
    seed: value("--seed"),
    counts: {
      characters: value("--characters"),
      locations: value("--locations"),
      organizations: value("--organizations"),
    },
  };
}

async function main() {
  assertGalaxyStressDatabase(process.env.DATABASE_URL);
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Refusing to build the stress world with NODE_ENV=production.",
    );
  }
  const { seed, counts } = readArgs(process.argv.slice(2));

  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const project = await prisma.project.findUnique({
      where: { slug: PROJECT_SLUG },
      include: {
        entities: { select: { id: true, type: true, slug: true } },
        eras: { select: { startDate: true, endDate: true } },
        timelineEvents: {
          select: {
            date: true,
            dateValue: true,
            endDate: true,
            endDateValue: true,
          },
        },
      },
    });
    if (!project) {
      throw new Error(`No "${PROJECT_SLUG}" world. Run the seed first.`);
    }
    const calendar = statusCalendarOf(project);

    const positions: number[] = [];
    if (project.timelineStart !== null) positions.push(project.timelineStart);
    if (project.timelineEnd !== null) positions.push(project.timelineEnd);
    for (const era of project.eras) positions.push(era.startDate, era.endDate);
    for (const event of project.timelineEvents) {
      const extent = eventExtent(event, calendar.mode);
      if (extent) positions.push(extent.start, extent.end);
    }
    if (positions.length === 0) {
      throw new Error(`The "${PROJECT_SLUG}" world has no placeable timeline.`);
    }
    const range = {
      start: Math.ceil(Math.min(...positions)),
      end: Math.floor(Math.max(...positions)),
    };

    const plan = planStressWorld({
      seed,
      counts,
      range,
      anchors: project.entities.map((e) => ({ id: e.id, type: e.type })),
    });

    const slugs = new Set(project.entities.map((e) => e.slug));
    const idOf = new Map<string, string>();
    const entityRows = plan.entities.map((entity) => {
      const slug = slugify(entity.name);
      if (slugs.has(slug)) {
        throw new Error(
          `The world already has "${slug}". It looks filled already; recreate the database and seed it again.`,
        );
      }
      slugs.add(slug);
      const id = randomUUID();
      idOf.set(entity.key, id);
      return {
        id,
        projectId: project.id,
        type: entity.type,
        name: entity.name,
        slug,
        summary: `A generated ${entity.type.toLowerCase()} for the galaxy stress test.`,
      };
    });
    const ref = (key: string) => idOf.get(key) ?? key;

    // The same stored forms prepareBounds writes for a date: a custom
    // calendar keeps the value with its label; a standard one an ISO date.
    const dateColumns = (position: number | null) => {
      if (position === null) return { date: null, dateValue: null };
      return calendar.mode === "custom"
        ? {
            date: customDateLabel(position, calendar.labels),
            dateValue: position,
          }
        : { date: formatIsoDate(eraYearToMs(position)), dateValue: null };
    };

    const statusRows = plan.entities.flatMap((entity) => {
      if (entity.born === null) return [];
      const labels = LIFE_LABELS[entity.type];
      const entityId = ref(entity.key);
      const rows = [
        {
          entityId,
          status: labels.start,
          position: 0,
          ...dateColumns(entity.born),
        },
      ];
      if (entity.ended !== null) {
        rows.push({
          entityId,
          status: labels.end,
          position: 1,
          ...dateColumns(entity.ended),
        });
      }
      return rows;
    });

    const relationshipRows = plan.relationships.map((rel) => {
      const start = dateColumns(rel.start);
      const end = dateColumns(rel.end);
      return {
        projectId: project.id,
        sourceEntityId: ref(rel.source),
        targetEntityId: ref(rel.target),
        kind: rel.kind,
        label: rel.label,
        targetLabel: rel.targetLabel,
        startDate: start.date,
        startDateValue: start.dateValue,
        endDate: end.date,
        endDateValue: end.dateValue,
      };
    });

    const byType = (type: EntityType) =>
      entityRows
        .filter((e) => e.type === type)
        .map((e) => ({ entityId: e.id }));
    await prisma.$transaction([
      prisma.entity.createMany({ data: entityRows }),
      prisma.character.createMany({ data: byType("CHARACTER") }),
      prisma.location.createMany({ data: byType("LOCATION") }),
      prisma.organization.createMany({ data: byType("ORGANIZATION") }),
      prisma.entityStatus.createMany({ data: statusRows }),
      prisma.relationship.createMany({ data: relationshipRows }),
      // The galaxy is read on the public wiki too.
      prisma.project.update({
        where: { id: project.id },
        data: { visibility: "PUBLIC" },
      }),
    ]);

    console.log(
      `Added ${entityRows.length} entities (${counts.characters} characters, ` +
        `${counts.locations} locations, ${counts.organizations} organizations), ` +
        `${statusRows.length} status changes, and ${relationshipRows.length} relationships ` +
        `to "${PROJECT_SLUG}", which now holds ${project.entities.length + entityRows.length} entities. ` +
        `Timeline range ${range.start} to ${range.end}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
