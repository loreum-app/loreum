-- Provider accounts a user removed as sign-in methods, so signing in with
-- one no longer links it again by email. A new table, which an API still
-- running the previous release ignores.
CREATE TABLE "removed_sign_in_methods" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "removedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "removed_sign_in_methods_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "removed_sign_in_methods_userId_idx" ON "removed_sign_in_methods"("userId");

CREATE UNIQUE INDEX "removed_sign_in_methods_provider_providerAccountId_key" ON "removed_sign_in_methods"("provider", "providerAccountId");

ALTER TABLE "removed_sign_in_methods" ADD CONSTRAINT "removed_sign_in_methods_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
