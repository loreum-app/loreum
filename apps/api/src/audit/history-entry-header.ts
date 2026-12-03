/**
 * Response header naming the history (ledger) entry a write recorded. A
 * client can pass the id to POST /projects/:slug/history/:id/undo. The web
 * app reads it cross-origin, so CORS exposes it (see common/cors.ts).
 */
export const HISTORY_ENTRY_HEADER = "Loreum-History-Entry";
