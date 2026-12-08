import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { backfillReferences } from "../src/references/backfill";

config();

/**
 * Indexes [[...]] references in existing content. Run once after deploying the
 * content_references migration; safe to run again.
 */
async function main() {
  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const indexed = await backfillReferences(prisma);
    console.log(`Indexed references in ${indexed} records.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
