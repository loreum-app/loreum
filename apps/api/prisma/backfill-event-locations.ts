import { readFileSync } from "fs";
import path from "path";
import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { markHistoryIncomplete } from "../src/audit/history-rows";
import { createPgAdapter } from "../src/prisma/pg-adapter";

config();

/**
 * Runs the event_locations_backfill migration's statement again: it sets
 * the location of each event that has none and exactly one location
 * participant. During a blue/green deploy the old release keeps saving
 * events without a location after the migration ran, so run this once the
 * old release has stopped serving. Safe to run again.
 */
const BACKFILL = readFileSync(
  path.join(
    __dirname,
    "migrations/20261230000200_event_locations_backfill/migration.sql",
  ),
  "utf8",
);

async function main() {
  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const count = await tx.$executeRawUnsafe(BACKFILL);
      // The statement doesn't say which worlds it changed.
      if (count) {
        const worlds = await tx.project.findMany({ select: { id: true } });
        await markHistoryIncomplete(
          tx,
          worlds.map(({ id }) => id),
        );
      }
      return count;
    });
    console.log(`Set the location of ${updated} events.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
