import type { OAuthProvider } from "@loreum/types";
import { Prisma } from "../../../generated/prisma/client";
import { OAUTH_PROVIDERS } from "../oauth/providers";

/**
 * Holds other sign-ups and verifications of `email`, in any case, until the
 * transaction ends. `users.email` is not unique, so checking for a verified
 * account and then making one is safe only under this lock.
 */
export async function lockEmail(
  tx: Prisma.TransactionClient,
  email: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('verified-email:' || lower(${email})))`;
}

/**
 * The providers that accounts with a verified `email`, in any case, sign in
 * with, in OAUTH_PROVIDERS order; empty when there are none.
 */
export async function providersOfVerifiedAccounts(
  tx: Prisma.TransactionClient,
  email: string,
): Promise<OAuthProvider[]> {
  const rows = await tx.$queryRaw<{ provider: string }[]>`
    SELECT DISTINCT a."provider" FROM "accounts" a
    JOIN "users" u ON u."id" = a."userId"
    WHERE lower(u."email") = lower(${email}) AND u."emailVerified" = true
  `;
  const found = new Set(rows.map((row) => row.provider));
  return OAUTH_PROVIDERS.filter((provider) => found.has(provider));
}
