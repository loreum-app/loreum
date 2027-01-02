/**
 * Signs an account out of every browser. Admin only; there is no UI for it.
 * Writes to the database in DATABASE_URL.
 *
 *   pnpm --filter api admin:end-sessions <email|username>
 *
 * The account's API keys and connected AI apps keep working; its owner
 * revokes those in each world's settings. Co-editing sockets close within
 * about 30 seconds, at the API's next check.
 *
 * Several accounts can give the same email; the script then lists their
 * usernames, and one of those picks the account.
 */
import "dotenv/config";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { PrismaClient } from "../generated/prisma/client";

async function main() {
  const [who] = process.argv.slice(2);
  if (!who) {
    throw new Error(
      "Usage: pnpm --filter api admin:end-sessions <email|username>",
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
    const { count } = await prisma.session.updateMany({
      where: { userId: user.id, isValid: true },
      data: { isValid: false },
    });
    console.log(`Ended ${count} sessions of ${user.username}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
