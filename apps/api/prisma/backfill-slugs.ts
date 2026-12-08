import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { backfillSlugs } from "../src/maintenance/slug-backfill";

config();

const USAGE = `Usage: pnpm db:backfill-slugs [--apply] [--include-accented]

Re-slugs records whose slug is empty or starts with "-" (names written in a
script the old slugify removed). Without --apply, prints the changes and
writes nothing. --include-accented also re-slugs names with accented Latin
letters, such as "Padmé", whose slug lost the letter.`;

/**
 * Replaces slugs an earlier slugify got wrong. See src/maintenance/slug-backfill.ts.
 * Safe to run again: a second run changes nothing.
 */
async function main() {
  const args = process.argv.slice(2);
  const known = new Set(["--apply", "--include-accented"]);
  const unknown = args.filter((arg) => !known.has(arg));
  if (unknown.length) {
    console.error(`Unknown option: ${unknown.join(" ")}\n\n${USAGE}`);
    process.exit(2);
  }
  const apply = args.includes("--apply");
  const includeAccented = args.includes("--include-accented");

  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const changes = await backfillSlugs(prisma, { apply, includeAccented });
    for (const c of changes) {
      const scope = c.projectId ? ` in project ${c.projectId}` : "";
      console.log(
        `${c.table} ${c.id}${scope} ${JSON.stringify(c.name)}: ${JSON.stringify(c.from)} -> ${JSON.stringify(c.to)}`,
      );
    }
    const verb = apply ? "Changed" : "Would change (dry run, nothing written)";
    console.log(
      `${verb}: ${changes.length} ${changes.length === 1 ? "slug" : "slugs"}.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
