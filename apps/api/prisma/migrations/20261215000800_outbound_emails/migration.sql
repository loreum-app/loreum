-- A record of every email the API tries to send, without its body: the
-- first feature to send email (operator alerts through Resend).
-- CreateTable
CREATE TABLE "outbound_emails" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "periodKey" TEXT,
    "recipientCount" INTEGER NOT NULL,
    "subject" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "error" TEXT,
    "digestedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbound_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "outbound_emails_kind_createdAt_idx" ON "outbound_emails"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "outbound_emails_kind_status_digestedAt_idx" ON "outbound_emails"("kind", "status", "digestedAt");

