import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import {
  backfillSpaceCodes,
  type SpaceCodeFailure,
} from "../src/maintenance/space-code-backfill";

config();

const USAGE = `Usage: pnpm db:backfill-space-codes [--apply]

Removes the codes "&#x20;" that releases before 0.17 wrote for spaces at the
start and end of lines, from texts and from their history. Without --apply,
prints how many it would change and writes nothing. Exits non-zero and names
any record it could not clean; run it again to retry them.`;

const nameOf = ({ projectId, model, targetId }: SpaceCodeFailure) =>
  `${model} ${targetId} in world ${projectId}`;

/**
 * Cleans texts of the codes for spaces. See
 * src/maintenance/space-code-backfill.ts. Safe to run again.
 */
async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((arg) => arg !== "--apply");
  if (unknown.length) {
    console.error(`Unknown option: ${unknown.join(" ")}\n\n${USAGE}`);
    process.exit(2);
  }
  const apply = args.includes("--apply");
  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const { records, entries, failed } = await backfillSpaceCodes(prisma, {
      apply,
      onFailure: (failure) =>
        console.error(`${nameOf(failure)} failed: ${failure.reason}`),
    });
    const verb = apply ? "Cleaned" : "Would clean (dry run, nothing written)";
    console.log(`${verb}: ${records} records, ${entries} history entries.`);
    if (failed.length) {
      console.error(
        `Could not clean ${failed.length} records; run it again to retry them:`,
      );
      for (const failure of failed) console.error(`  ${nameOf(failure)}`);
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
