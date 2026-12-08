import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { backfillNameSlugs } from "../src/maintenance/name-slug-backfill";

config();

const USAGE = `Usage: pnpm db:backfill-name-slugs [--apply]

Stores the slug form of other names saved before it was stored, so their
addresses lead to their entities. Without --apply, prints the changes and
writes nothing.`;

/** See src/maintenance/name-slug-backfill.ts. Safe to run again. */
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
    const changes = await backfillNameSlugs(prisma, { apply });
    for (const c of changes) {
      console.log(
        `entity name ${c.id} ${JSON.stringify(c.name)}: ${JSON.stringify(c.slug)}`,
      );
    }
    const verb = apply ? "Stored" : "Would store (dry run, nothing written)";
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
