-- Sign-in no longer joins or blocks by email: each provider account is its
-- own Loreum account, and two accounts may give the same address. Accounts
-- created through Discord or LinkedIn prove their address with an emailed
-- code, kept in email_verifications.
--
-- Expand only. 0.11.2 reads users by email with findUnique, which still
-- works without the unique index; there it can only match the first of
-- several accounts, which matters only after a rollback (see the 0.12.0
-- upgrade note).
--
-- Dropping the index takes an ACCESS EXCLUSIVE lock on "users", which the
-- previous release keeps querying during the deploy. Waiting behind a long
-- transaction would queue every query on the table behind this one, so give
-- up after 5 seconds instead. The migration runs as one transaction, so it
-- then fails with nothing changed: mark it rolled back with
-- `prisma migrate resolve --rolled-back`, and deploy again.
SET lock_timeout = '5s';

DROP INDEX "users_email_key";

CREATE TABLE "email_verifications" (
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "sendsInWindow" INTEGER NOT NULL DEFAULT 1,
    "windowStartedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_verifications_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Accounts that 0.11.2 created with Google after 20261224000200_user_email_verified
-- ran. Each signed in with Google, which gave the address, so none of them
-- has to enter a code. An account 0.11.2 creates after this point is marked
-- at its next Google sign-in (AuthService).
UPDATE "users" SET "emailVerified" = true
WHERE "emailVerified" = false AND EXISTS (
  SELECT 1 FROM "accounts"
  WHERE "accounts"."userId" = "users"."id" AND "accounts"."provider" = 'google'
);

RESET lock_timeout;
