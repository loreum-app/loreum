/**
 * Sets or clears an account's own image storage limit, which applies where it
 * is larger than what the account's plan gives, whether billing is on or off.
 * Admin only;
 * there is no UI for it. Writes to the database in DATABASE_URL.
 *
 *   pnpm --filter api admin:storage <email|username> <size>   e.g. 5GB, 750MB
 *   pnpm --filter api admin:storage <email|username> clear    back to the plan's allowance
 *
 * Several accounts can give the same email; the script then lists their
 * usernames, and one of those picks the account.
 */
import "dotenv/config";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { PrismaClient } from "../generated/prisma/client";
import { parseStorageSize } from "../src/billing/storage-size";
import { formatBytes } from "../src/billing/entitlements.service";

async function main() {
  const [who, sizeArg] = process.argv.slice(2);
  if (!who || !sizeArg) {
    throw new Error(
      "Usage: pnpm --filter api admin:storage <email|username> <size|clear>, e.g. 5GB",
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
    const users = await prisma.user.findMany({
      where: who.includes("@")
        ? { email: { equals: who, mode: "insensitive" } }
        : { username: who },
      select: { id: true, username: true },
    });
    if (users.length === 0) throw new Error(`No account matches ${who}.`);
    if (users.length > 1) {
      throw new Error(
        `${users.length} accounts use ${who}: ${users.map((u) => u.username).join(", ")}. Pass one of these usernames instead.`,
      );
    }
    const user = users[0]!;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        imageStorageOverrideBytes: override === null ? null : BigInt(override),
      },
    });
    console.log(
      override === null
        ? `${user.username} now has the image storage of their plan.`
        : `${user.username} now has ${formatBytes(override)} of image storage (${override} bytes).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
