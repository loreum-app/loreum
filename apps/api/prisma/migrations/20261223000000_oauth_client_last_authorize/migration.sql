-- Expand only: a nullable column that older code ignores. The daily prune
-- of unused dynamic clients measures from it (or from createdAt when null).
ALTER TABLE "oauth_clients" ADD COLUMN "lastAuthorizeAt" TIMESTAMP(3);
