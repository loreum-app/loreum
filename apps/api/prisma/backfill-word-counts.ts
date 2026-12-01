import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { backfillWordCounts } from "../src/storyboard/word-count-backfill";

config();

/**
 * Stores word counts for scene prose written before the manuscript release. Run
 * once after deploying the scene_manuscript migration; safe to run again.
 */
async function main() {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const corrected = await backfillWordCounts(prisma);
    console.log(`Updated word counts on ${corrected} scenes.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
