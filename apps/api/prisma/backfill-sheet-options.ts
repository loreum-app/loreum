import { config } from "dotenv";
import { PrismaClient } from "../generated/prisma/client";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { backfillSheetOptions } from "../src/maintenance/sheet-option-backfill";

config();

const USAGE = `Usage: pnpm db:backfill-sheet-options [--apply]

Converts the ability score and signed number options that 0.12 stored in types'
fields to score boxes with a calculated modifier and the signed number format.
Without --apply, prints how many would change and writes nothing.`;

/** See src/maintenance/sheet-option-backfill.ts. Safe to run again. */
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
    const result = await backfillSheetOptions(prisma, {
      apply,
      onBatch: ({ schemas }) => console.log(`Schemas so far: ${schemas}.`),
    });
    const verb = apply
      ? "Converted"
      : "Would convert (dry run, nothing written)";
    console.log(
      `${verb}: ${result.schemas} schemas, with ${result.abilityScores} ability scores and ${result.signedNumbers} signed numbers.`,
    );
    for (const { projectId, type, key } of result.unconverted) {
      console.log(
        `Left as it is: ${JSON.stringify(key)} of type ${type} in world ${projectId}. A formula can't read this key, so its modifier has to be set up by hand.`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
