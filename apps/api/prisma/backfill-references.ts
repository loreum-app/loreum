import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { backfillReferences } from "../src/references/backfill";

config();

/**
 * Indexes [[...]] references in existing content. Run once after deploying the
 * content_references migration; safe to run again.
 */
async function main() {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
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
