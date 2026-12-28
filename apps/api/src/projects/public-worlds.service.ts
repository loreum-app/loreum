import { Injectable } from "@nestjs/common";
import type { PublicWorldPage, PublicWorldSort } from "@loreum/types";
import { Prisma } from "../../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { SITTING_MAX_MS } from "../audit/sittings";
import { worldCredit, worldCreditSelect } from "../profiles/profile-rules";
import { EntityImageUrls } from "../images/entity-image-urls";
import {
  ListPublicWorldsQueryDto,
  PUBLIC_WORLDS_PAGE_SIZE,
} from "./dto/list-public-worlds.dto";
import { escapeLike } from "../common/utils/same-text";

/**
 * The window "active" counts changes in. The Free plan keeps 7 days of
 * history, so a longer window would rank paid worlds on history free worlds
 * no longer have.
 */
export const ACTIVITY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const ORDER_BY: Record<PublicWorldSort, Prisma.Sql> = {
  updated: Prisma.sql`"updatedAt" DESC`,
  active: Prisma.sql`"recentChanges" DESC, "updatedAt" DESC`,
  newest: Prisma.sql`"createdAt" DESC`,
  records: Prisma.sql`"recordCount" DESC, "updatedAt" DESC`,
  name: Prisma.sql`lower("name") ASC`,
};

interface RankedWorld {
  id: string;
  recordCount: number;
  updatedAt: Date;
}

/** ILIKE pattern matching `text` anywhere, with its wildcards taken literally. */
function containsPattern(text: string): string {
  return `%${escapeLike(text)}%`;
}

@Injectable()
export class PublicWorldsService {
  constructor(
    private prisma: PrismaService,
    private imageUrls: EntityImageUrls,
  ) {}

  /**
   * A page of the public worlds directory. Lists PUBLIC worlds only: UNLISTED
   * worlds are reachable by direct link but must never be discoverable here.
   *
   * A world's updatedAt is its latest history entry, or the project row's own
   * update time if later, since editing a world's records does not touch the
   * project row. `now` sets the end of the activity window.
   */
  async list(
    query: ListPublicWorldsQueryDto,
    now: Date = new Date(),
  ): Promise<PublicWorldPage> {
    const sort = query.sort ?? "updated";
    const limit = query.limit ?? PUBLIC_WORLDS_PAGE_SIZE;
    const offset = query.offset ?? 0;
    const text = query.q?.trim();
    const since = new Date(now.getTime() - ACTIVITY_WINDOW_MS);

    const matches = text
      ? Prisma.sql`AND (
          p."name" ILIKE ${containsPattern(text)}
          OR p."description" ILIKE ${containsPattern(text)}
          OR (p."creditKind" = 'CUSTOM' AND p."creditName" ILIKE ${containsPattern(text)})
          OR (p."creditKind" = 'PROFILE' AND EXISTS (
            SELECT 1 FROM user_profiles pr
            WHERE pr."userId" = p."ownerId"
              AND pr."published"
              AND pr."displayName" ILIKE ${containsPattern(text)}
          ))
        )`
      : Prisma.empty;

    // One row past the page shows whether another page follows.
    const ranked = await this.prisma.$queryRaw<RankedWorld[]>`
      WITH listed AS (
        SELECT
          p."id",
          p."name",
          p."createdAt",
          -- Entities the story cutoff hides aren't counted (see
          -- projects.hiddenRecordCount), here and in the "records" order.
          (SELECT count(*)::int FROM entities e WHERE e."projectId" = p."id")
            - p."hiddenRecordCount" AS "recordCount",
          (SELECT count(*)::int FROM ledger_entries l
            WHERE l."projectId" = p."id" AND l."createdAt" >= ${since})
            AS "recentChanges",
          GREATEST(
            p."updatedAt",
            -- An automatic save extends an entry for at most SITTING_MAX_MS
            -- after it began, so no entry older than that has a later change
            -- than the newest one.
            (SELECT max(COALESCE(l."lastChangedAt", l."createdAt"))
              FROM ledger_entries l
              WHERE l."projectId" = p."id" AND l."createdAt" >= (
                SELECT max(n."createdAt") FROM ledger_entries n
                WHERE n."projectId" = p."id"
              ) - ${SITTING_MAX_MS}::float8 * interval '1 millisecond')
          ) AS "updatedAt"
        FROM projects p
        WHERE p."visibility" = 'PUBLIC' ${matches}
      )
      SELECT "id", "recordCount", "updatedAt" FROM listed
      ORDER BY ${ORDER_BY[sort]}, "id" ASC
      LIMIT ${limit + 1} OFFSET ${offset}
    `;

    const page = ranked.slice(0, limit);
    const rows = await this.prisma.project.findMany({
      where: {
        id: { in: page.map((world) => world.id) },
        visibility: "PUBLIC",
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        ...worldCreditSelect,
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));

    return {
      // A world made private between the two queries is left out.
      worlds: page.flatMap(({ id, recordCount, updatedAt }) => {
        const row = byId.get(id);
        if (!row) return [];
        const { name, slug, description } = row;
        return [
          {
            id,
            name,
            slug,
            description,
            credit: worldCredit(row, (imageId) =>
              this.imageUrls.urlFor(imageId),
            ),
            recordCount,
            updatedAt: updatedAt.toISOString(),
          },
        ];
      }),
      nextOffset: ranked.length > limit ? offset + limit : null,
    };
  }
}
