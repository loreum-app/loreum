-- Lets every try of a queued email update one row (see OutboundMail), so a
-- retry after a recorded send does not send again. Both columns are
-- additions an API still running the previous release ignores. Each earlier
-- row recorded one try.
ALTER TABLE "outbound_emails" ADD COLUMN "idempotencyKey" TEXT;
ALTER TABLE "outbound_emails" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 1;
