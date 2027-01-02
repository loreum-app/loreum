import { BadRequestException } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client";
import { columnsOf, recordedTables, type Table } from "./record-snapshot";
import type { Tx } from "./record-snapshot";

/*
 * How much one world holds. Lists, maps, and exports read all of a world at
 * once, so the limit on a world is also the limit on what one answer takes in
 * memory. That holds while no answer repeats a long text for every record that
 * links to it: a list gives a linked record by its name.
 */

/** An object, so tests can lower it. */
export const worldLimits = {
  /**
   * The most bytes a world's records hold (see worldSize), on every plan. That
   * is about a hundred novels, or several times the largest world so far.
   */
  bytes: 100_000_000,
  /**
   * The most bytes of earlier and later values on one page of the history. The
   * changes past it are listed without theirs; each can be read by itself.
   */
  historyPageBytes: 16_000_000,
};

/**
 * What a row counts for besides its values: about what its field names take
 * in an answer. Without it, a world of empty records would hold nothing.
 */
const ROW_BYTES = 300;

/** Refuses a change that makes a full world larger. */
export class WorldFull extends BadRequestException {
  constructor() {
    super("This world is full. Delete something before you add more.");
  }
}

/** Parts without an index by world, found through the record they belong to. */
const PART_OF: Partial<Record<Table, [column: string, owner: Table]>> = {
  character: ["entityId", "entity"],
  location: ["entityId", "entity"],
  organization: ["entityId", "entity"],
  item: ["entityId", "entity"],
  entityName: ["entityId", "entity"],
  entityStatus: ["entityId", "entity"],
  entityTag: ["entityId", "entity"],
  entityImage: ["entityId", "entity"],
  treePlace: ["layoutId", "treeLayout"],
  treeLevel: ["layoutId", "treeLayout"],
  timelineEventEntity: ["timelineEventId", "timelineEvent"],
  loreArticleEntity: ["loreArticleId", "loreArticle"],
  loreArticleTag: ["loreArticleId", "loreArticle"],
  plotPointEntity: ["plotPointId", "plotPoint"],
  sceneCharacter: ["sceneId", "scene"],
  sceneSetting: ["sceneId", "scene"],
  sceneArc: ["sceneId", "scene"],
  mapPlacement: ["mapId", "map"],
  mapRoute: ["mapId", "map"],
  questNodeCharacter: ["nodeId", "questNode"],
  questPath: ["questId", "quest"],
  conversationLine: ["conversationId", "conversation"],
  scriptText: ["trackId", "scriptTrack"],
};

const names = new Map(recordedTables().map(({ table, name }) => [table, name]));

/**
 * The size of one table's rows. Postgres knows the length of a text without
 * reading it, so only long JSON values are read.
 */
function sizeOfTable(table: Table, projectId: string): Prisma.Sql {
  const sizes = [...columnsOf(table)]
    // Dates and switches, which ROW_BYTES covers.
    .filter((column) => !/(At|^secret|^projectId)$/.test(column))
    .map((column) => `coalesce(octet_length(r."${column}"::text), 0)`);
  const size = Prisma.raw(
    `coalesce(sum(${[ROW_BYTES, ...sizes].join(" + ")}), 0) AS "bytes"`,
  );
  const rows = Prisma.raw(`"${names.get(table)}" r`);
  const part = PART_OF[table];
  if (!part) {
    const world = Prisma.raw(table === "project" ? `r."id"` : `r."projectId"`);
    return Prisma.sql`SELECT ${size} FROM ${rows} WHERE ${world} = ${projectId}`;
  }
  const [column, owner] = part;
  const owners = Prisma.raw(
    `"${names.get(owner)}" o ON o."id" = r."${column}"`,
  );
  return Prisma.sql`
    SELECT ${size} FROM ${rows} JOIN ${owners}
    WHERE o."projectId" = ${projectId}`;
}

/**
 * The bytes a world's records and the links in their texts take, about as many
 * as an answer with all of them has. Uploaded files have a limit of their own.
 */
export async function worldSize(
  db: Pick<Tx, "$queryRaw">,
  projectId: string,
): Promise<number> {
  const parts = recordedTables()
    .filter(({ table }) => table !== "image")
    .map(({ table }) => sizeOfTable(table, projectId));
  // A text of a few characters can hold a link, whose row is much longer.
  parts.push(Prisma.sql`
    SELECT coalesce(sum(${ROW_BYTES} + octet_length("target")
      + coalesce(octet_length("label"), 0)), 0) AS "bytes"
    FROM "content_references" WHERE "projectId" = ${projectId}`);
  const [row] = await db.$queryRaw<{ bytes: bigint }[]>`
    SELECT sum("bytes")::bigint AS "bytes"
    FROM (${Prisma.join(parts, " UNION ALL ")}) parts`;
  return Number(row!.bytes);
}

/**
 * Refuses a change that leaves a world over its limit and larger than it was.
 * A world that is over it can still be made smaller, and edited without
 * growing. `committed` reads the world as it was before the change.
 */
export async function assertWorldFits(
  tx: Tx,
  committed: Pick<Tx, "$queryRaw">,
  projectId: string,
): Promise<void> {
  const size = await worldSize(tx, projectId);
  if (size <= worldLimits.bytes) return;
  if (size > (await worldSize(committed, projectId))) throw new WorldFull();
}
