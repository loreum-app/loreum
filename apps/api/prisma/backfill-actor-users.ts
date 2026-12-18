import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { backfillActorUsers } from "../src/maintenance/actor-user-backfill";

config();

/**
 * Records the person behind history entries written before 0.13.0. See
 * src/maintenance/actor-user-backfill.ts. Safe to run again.
 */
async function main() {
  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const { scanned, updated } = await backfillActorUsers(prisma, {
      onBatch: (progress) =>
        console.log(
          `Looked at ${progress.scanned} entries, set ${progress.updated}.`,
        ),
    });
    console.log(
      `Done: set the person on ${updated} of ${scanned} history entries without one. Entries whose user, API key, or connection was deleted stay without one.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
