import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import type {
  AdminFunnel,
  AdminMetrics,
  PeriodComparison,
  SignInProviderCount,
  TopWorld,
  WeeklyCount,
} from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { AppConfig } from "../config/app.config";
import { enabledOAuthProviders } from "../auth/oauth/providers";
import { worldCredit, worldCreditSelect } from "../profiles/profile-rules";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKS_SHOWN = 26;
const TOP_WORLDS = 10;

/**
 * The account a ledger entry's actor belongs to. A change made in the app
 * names the user; one made with an API key or by a connected AI client names
 * the key or connection, whose owner is the account.
 */
const ACTING_USER = Prisma.sql`
  COALESCE(wrote."userId", CASE le."actorType"
    WHEN 'user' THEN le."actorId"
    WHEN 'api_key' THEN ak."userId"
    WHEN 'oauth_connection' THEN mc."userId"
  END)`;
const ACTOR_JOINS = Prisma.sql`
  LEFT JOIN "api_keys" ak
    ON le."actorType" = 'api_key' AND ak."id" = le."actorId"
  LEFT JOIN "mcp_connections" mc
    ON le."actorType" = 'oauth_connection' AND mc."id" = le."actorId"
  LEFT JOIN LATERAL unnest(le."contributorUserIds") AS wrote("userId")
    ON true`;

/**
 * Usage figures for the admin dashboard, computed from the live tables on
 * each request. The tables are small enough that a few aggregate queries
 * answer in milliseconds, so nothing is cached.
 *
 * Weekly activity comes from the ledger: User.lastActiveAt keeps only the
 * latest activity, and a session's times move as it is reused, so neither
 * has history. The ledger keeps every change with its time and actor, so it
 * measures "users who made changes", which leaves out people who only read.
 */
@Injectable()
export class AdminMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  async metrics(): Promise<AdminMetrics> {
    const now = new Date();
    const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
    const firstWeek = new Date(
      startOfWeek(now).getTime() - (WEEKS_SHOWN - 1) * 7 * DAY_MS,
    );

    const [
      userCounts,
      changers,
      aiConnections,
      worldCounts,
      imageStorage,
      weeklySignUps,
      weeklyChangers,
      funnel,
      signInProviders,
      topWorlds,
    ] = await Promise.all([
      this.userCounts(ago),
      this.usersWhoMadeChanges(ago),
      this.aiConnections(ago(30)),
      this.worldCounts(ago(30)),
      this.imageStorage(ago(30)),
      this.weeklySignUps(firstWeek),
      this.weeklyUsersWhoMadeChanges(firstWeek),
      this.funnel(),
      this.signInProviders(),
      this.topWorlds(ago(30)),
    ]);

    return {
      generatedAt: now.toISOString(),
      users: { total: userCounts.total, newLast30Days: userCounts.new30 },
      signUps: {
        last7Days: { current: userCounts.new7, previous: userCounts.prev7 },
        last30Days: { current: userCounts.new30, previous: userCounts.prev30 },
      },
      activeUsers: {
        last7Days: userCounts.active7,
        last30Days: userCounts.active30,
      },
      returningUsers: userCounts.returning,
      usersWhoMadeChanges: changers,
      aiConnections,
      worlds: worldCounts,
      imageStorage,
      weeklySignUps: fillWeeks(firstWeek, weeklySignUps),
      weeklyUsersWhoMadeChanges: fillWeeks(firstWeek, weeklyChangers),
      funnel,
      signInProviders,
      topWorlds,
    };
  }

  private async userCounts(ago: (days: number) => Date) {
    const row = await aggregateRow(
      this.prisma.$queryRaw<
        {
          total: bigint;
          new7: bigint;
          prev7: bigint;
          new30: bigint;
          prev30: bigint;
          active7: bigint;
          active30: bigint;
          returning: bigint;
        }[]
      >`
      SELECT
        COUNT(*) AS "total",
        COUNT(*) FILTER (WHERE "createdAt" >= ${ago(7)}) AS "new7",
        COUNT(*) FILTER (WHERE "createdAt" >= ${ago(14)} AND "createdAt" < ${ago(7)}) AS "prev7",
        COUNT(*) FILTER (WHERE "createdAt" >= ${ago(30)}) AS "new30",
        COUNT(*) FILTER (WHERE "createdAt" >= ${ago(60)} AND "createdAt" < ${ago(30)}) AS "prev30",
        COUNT(*) FILTER (WHERE "lastActiveAt" >= ${ago(7)}) AS "active7",
        COUNT(*) FILTER (WHERE "lastActiveAt" >= ${ago(30)}) AS "active30",
        COUNT(*) FILTER (
          WHERE "createdAt" < ${ago(30)} AND "lastActiveAt" >= ${ago(30)}
        ) AS "returning"
      FROM "users"
    `,
    );
    return {
      total: Number(row.total),
      new7: Number(row.new7),
      prev7: Number(row.prev7),
      new30: Number(row.new30),
      prev30: Number(row.prev30),
      active7: Number(row.active7),
      active30: Number(row.active30),
      returning: Number(row.returning),
    };
  }

  private async usersWhoMadeChanges(
    ago: (days: number) => Date,
  ): Promise<{ last7Days: PeriodComparison; last30Days: PeriodComparison }> {
    const row = await aggregateRow(
      this.prisma.$queryRaw<
        { now7: bigint; prev7: bigint; now30: bigint; prev30: bigint }[]
      >`
      SELECT
        COUNT(DISTINCT ${ACTING_USER}) FILTER (WHERE le."createdAt" >= ${ago(7)}) AS "now7",
        COUNT(DISTINCT ${ACTING_USER}) FILTER (
          WHERE le."createdAt" >= ${ago(14)} AND le."createdAt" < ${ago(7)}
        ) AS "prev7",
        COUNT(DISTINCT ${ACTING_USER}) FILTER (WHERE le."createdAt" >= ${ago(30)}) AS "now30",
        COUNT(DISTINCT ${ACTING_USER}) FILTER (
          WHERE le."createdAt" >= ${ago(60)} AND le."createdAt" < ${ago(30)}
        ) AS "prev30"
      FROM "ledger_entries" le
      ${ACTOR_JOINS}
      WHERE le."createdAt" >= ${ago(60)}
    `,
    );
    return {
      last7Days: { current: Number(row.now7), previous: Number(row.prev7) },
      last30Days: { current: Number(row.now30), previous: Number(row.prev30) },
    };
  }

  private async aiConnections(since: Date) {
    const row = await aggregateRow(
      this.prisma.$queryRaw<
        { active: bigint; users: bigint; recent: bigint }[]
      >`
      SELECT
        COUNT(*) AS "active",
        COUNT(DISTINCT "userId") AS "users",
        COUNT(*) FILTER (WHERE "createdAt" >= ${since}) AS "recent"
      FROM "mcp_connections"
      WHERE "revokedAt" IS NULL
    `,
    );
    return {
      active: Number(row.active),
      usersWithActive: Number(row.users),
      connectedLast30Days: Number(row.recent),
    };
  }

  private async worldCounts(since: Date) {
    const row = await aggregateRow(
      this.prisma.$queryRaw<
        { total: bigint; public: bigint; recent: bigint }[]
      >`
      SELECT
        COUNT(*) AS "total",
        COUNT(*) FILTER (WHERE "visibility" = 'PUBLIC') AS "public",
        COUNT(*) FILTER (WHERE "createdAt" >= ${since}) AS "recent"
      FROM "projects"
    `,
    );
    return {
      total: Number(row.total),
      public: Number(row.public),
      createdLast30Days: Number(row.recent),
    };
  }

  private async imageStorage(since: Date) {
    const row = await aggregateRow(
      this.prisma.$queryRaw<
        {
          original: bigint | null;
          resized: bigint | null;
          added: bigint | null;
        }[]
      >`
      WITH per_image AS (
        SELECT
          i."createdAt",
          i."byteSize"::bigint AS "original",
          COALESCE(SUM(v."byteSize"), 0)::bigint AS "resized"
        FROM "images" i
        LEFT JOIN "image_variants" v ON v."imageId" = i."id"
        GROUP BY i."id"
      )
      SELECT
        SUM("original")::bigint AS "original",
        SUM("resized")::bigint AS "resized",
        SUM("original" + "resized") FILTER (WHERE "createdAt" >= ${since})::bigint AS "added"
      FROM per_image
    `,
    );
    const originalBytes = Number(row.original ?? 0);
    const resizedBytes = Number(row.resized ?? 0);
    return {
      totalBytes: originalBytes + resizedBytes,
      originalBytes,
      resizedBytes,
      addedLast30DaysBytes: Number(row.added ?? 0),
    };
  }

  private async weeklySignUps(firstWeek: Date) {
    return this.prisma.$queryRaw<{ week: Date; count: bigint }[]>`
      SELECT date_trunc('week', "createdAt") AS "week", COUNT(*) AS "count"
      FROM "users"
      WHERE "createdAt" >= ${firstWeek}
      GROUP BY 1
    `;
  }

  private async weeklyUsersWhoMadeChanges(firstWeek: Date) {
    return this.prisma.$queryRaw<{ week: Date; count: bigint }[]>`
      SELECT
        date_trunc('week', le."createdAt") AS "week",
        COUNT(DISTINCT ${ACTING_USER}) AS "count"
      FROM "ledger_entries" le
      ${ACTOR_JOINS}
      WHERE le."createdAt" >= ${firstWeek}
      GROUP BY 1
    `;
  }

  private async funnel(): Promise<AdminFunnel> {
    const row = await aggregateRow(
      this.prisma.$queryRaw<
        {
          signedUp: bigint;
          createdWorld: bigint;
          with10: bigint;
          with50: bigint;
          connected: bigint;
        }[]
      >`
      WITH largest_world AS (
        SELECT p."ownerId", MAX(entity_count) AS "entities"
        FROM "projects" p
        CROSS JOIN LATERAL (
          SELECT COUNT(*) AS entity_count FROM "entities" e WHERE e."projectId" = p."id"
        ) counted
        GROUP BY p."ownerId"
      )
      SELECT
        (SELECT COUNT(*) FROM "users") AS "signedUp",
        (SELECT COUNT(*) FROM largest_world) AS "createdWorld",
        (SELECT COUNT(*) FROM largest_world WHERE "entities" >= 10) AS "with10",
        (SELECT COUNT(*) FROM largest_world WHERE "entities" >= 50) AS "with50",
        (SELECT COUNT(DISTINCT "userId") FROM "mcp_connections") AS "connected"
    `,
    );
    return {
      signedUp: Number(row.signedUp),
      createdWorld: Number(row.createdWorld),
      worldWith10Entities: Number(row.with10),
      worldWith50Entities: Number(row.with50),
      connectedAiClient: Number(row.connected),
    };
  }

  /**
   * Every provider the sign-in page offers, in its order, with 0 when no
   * account uses it yet, then providers that still have accounts but are no
   * longer offered, most accounts first. Offered means what
   * GET /v1/auth/providers returns.
   */
  private async signInProviders(): Promise<SignInProviderCount[]> {
    const rows = await this.prisma.$queryRaw<
      { provider: string; users: bigint }[]
    >`
      SELECT "provider", COUNT(DISTINCT "userId") AS "users"
      FROM "accounts"
      GROUP BY "provider"
      ORDER BY "users" DESC, "provider"
    `;
    const counts = new Map(
      rows.map((row) => [row.provider, Number(row.users)]),
    );
    const offered = enabledOAuthProviders(this.config);
    const offeredCounts = offered.map((provider) => ({
      provider,
      users: counts.get(provider) ?? 0,
      offered: true,
    }));
    const offeredNames = new Set<string>(offered);
    const withdrawnCounts = rows
      .filter((row) => !offeredNames.has(row.provider))
      .map((row) => ({
        provider: row.provider,
        users: Number(row.users),
        offered: false,
      }));
    return [...offeredCounts, ...withdrawnCounts];
  }

  private async topWorlds(since: Date): Promise<TopWorld[]> {
    const busiest = await this.prisma.$queryRaw<
      {
        projectId: string;
        visibility: "PUBLIC" | "PRIVATE" | "UNLISTED";
        changes: bigint;
        entities: bigint;
      }[]
    >`
      WITH busiest AS (
        SELECT "projectId", COUNT(*) AS "changes"
        FROM "ledger_entries"
        WHERE "createdAt" >= ${since}
        GROUP BY "projectId"
        ORDER BY "changes" DESC, "projectId"
        LIMIT ${TOP_WORLDS}
      )
      SELECT
        b."projectId",
        p."visibility",
        b."changes",
        (SELECT COUNT(*) FROM "entities" e WHERE e."projectId" = p."id") AS "entities"
      FROM busiest b
      JOIN "projects" p ON p."id" = b."projectId"
      ORDER BY b."changes" DESC, b."projectId"
    `;

    // Only worlds listed publicly are named. An unlisted world is readable by
    // link but its owner has not published it, so it is treated as private.
    // A public world is shown as its wiki shows it: by its credit, resolved
    // with the wiki's own rule, never by the owner's account.
    const publicIds = busiest
      .filter((row) => row.visibility === "PUBLIC")
      .map((row) => row.projectId);
    const publicWorlds = await this.prisma.project.findMany({
      // A world made private between the two queries is not named.
      where: { id: { in: publicIds }, visibility: "PUBLIC" },
      select: { id: true, name: true, slug: true, ...worldCreditSelect },
    });
    const byId = new Map(publicWorlds.map((world) => [world.id, world]));

    return busiest.map((row): TopWorld => {
      const counts = {
        changesLast30Days: Number(row.changes),
        entities: Number(row.entities),
      };
      const world = byId.get(row.projectId);
      return row.visibility === "PUBLIC" && world
        ? {
            visibility: "PUBLIC",
            name: world.name,
            slug: world.slug,
            credit: worldCredit(world, (imageId) =>
              this.config.imageUrl(imageId),
            ),
            ...counts,
          }
        : { visibility: "PRIVATE", ...counts };
    });
  }
}

/** The single row of an aggregate query without GROUP BY, which Postgres always returns. */
async function aggregateRow<T>(query: Promise<T[]>): Promise<T> {
  const [row] = await query;
  if (!row) throw new Error("Aggregate query returned no row");
  return row;
}

/** Monday 00:00 UTC of the week containing the instant, as Postgres's date_trunc('week') gives. */
function startOfWeek(instant: Date): Date {
  const day = new Date(
    Date.UTC(
      instant.getUTCFullYear(),
      instant.getUTCMonth(),
      instant.getUTCDate(),
    ),
  );
  const daysSinceMonday = (day.getUTCDay() + 6) % 7;
  return new Date(day.getTime() - daysSinceMonday * DAY_MS);
}

/** Every week from firstWeek through the current one, with 0 for a week without rows. */
function fillWeeks(
  firstWeek: Date,
  rows: { week: Date; count: bigint }[],
): WeeklyCount[] {
  const byWeek = new Map(
    rows.map((row) => [row.week.toISOString().slice(0, 10), Number(row.count)]),
  );
  return Array.from({ length: WEEKS_SHOWN }, (_, index) => {
    const weekStart = new Date(firstWeek.getTime() + index * 7 * DAY_MS)
      .toISOString()
      .slice(0, 10);
    return { weekStart, count: byWeek.get(weekStart) ?? 0 };
  });
}
