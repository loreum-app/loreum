/**
 * Sets or clears an account's image storage override, which replaces the
 * plan's allowance on any plan and whether billing is on or off. Admin only;
 * there is no UI for it. Writes to the database in DATABASE_URL.
 *
 *   pnpm --filter api admin:storage <email> <size>   e.g. 5GB, 750MB
 *   pnpm --filter api admin:storage <email> clear    back to the plan's allowance
 */
import "dotenv/config";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { PrismaClient } from "../generated/prisma/client";
import { parseStorageSize } from "../src/billing/storage-size";
import { formatBytes } from "../src/billing/entitlements.service";

async function main() {
  const [email, sizeArg] = process.argv.slice(2);
  if (!email || !sizeArg) {
    throw new Error(
      "Usage: pnpm --filter api admin:storage <email> <size|clear>, e.g. 5GB",
    );
  }
  const override =
    sizeArg.toLowerCase() === "clear" ? null : parseStorageSize(sizeArg);
  if (override === null && sizeArg.toLowerCase() !== "clear") {
    throw new Error(
      `"${sizeArg}" is not a size. Use a number with B, KB, MB, GB, or TB, or "clear".`,
    );
  }

  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!user) throw new Error(`No account uses the email ${email}.`);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        imageStorageOverrideBytes: override === null ? null : BigInt(override),
      },
    });
    console.log(
      override === null
        ? `${email} now has the image storage of their plan.`
        : `${email} now has ${formatBytes(override)} of image storage (${override} bytes).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
