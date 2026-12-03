import type { Response } from "express";

/**
 * Response header naming the history (ledger) entry a write recorded. A
 * client can pass the id to POST /projects/:slug/history/:id/undo. The web
 * app reads it cross-origin, so CORS exposes it (see common/cors.ts).
 */
export const HISTORY_ENTRY_HEADER = "Loreum-History-Entry";

/** Names the history entry a write recorded, so the client can undo it. */
export function setHistoryEntryHeader(
  res: Response,
  historyEntryId: string | null,
): void {
  if (historyEntryId) res.setHeader(HISTORY_ENTRY_HEADER, historyEntryId);
}
