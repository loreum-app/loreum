/**
 * Writes the whole search index again from the records. Search keeps working
 * meanwhile, and the API can be serving. Safe to stop and to run again: a run
 * that was stopped is finished by the API's own search-index job.
 *
 *   pnpm --filter api search:rebuild
 */
import "dotenv/config";
import { PrismaClient } from "../generated/prisma/client";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { fillSearchIndex, restartSearchFill } from "../src/search/search-fill";

async function main() {
  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await restartSearchFill(prisma);
    const rows = await fillSearchIndex(prisma);
    console.log(`Indexed ${rows} rows.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
