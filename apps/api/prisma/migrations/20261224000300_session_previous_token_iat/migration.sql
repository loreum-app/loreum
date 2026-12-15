-- Issued-at of the token a session's last rotation replaced, so only that
-- token is answered with the newest one during the grace period. Nullable,
-- so adding it rewrites nothing and the previous release ignores it.
ALTER TABLE "sessions" ADD COLUMN "previousTokenIat" INTEGER;
