import { HocuspocusProviderWebsocket } from "@hocuspocus/provider";
import { COLLAB_PATH } from "@loreum/types";
import { API_ORIGIN } from "@/lib/api";

/* The connection to the co-editing server, and when to try it again. */

export const SOCKET_TIMES = {
  /** A connection that hasn't synced by then is given up. */
  joinMs: 20_000,
  firstRetryMs: 500,
  longestRetryMs: 30_000,
  /** After "full" or a limit, which passes only with time. */
  limitedMs: 30_000,
  /** A connection that lasted this long starts the waits from the beginning. */
  steadyMs: 10_000,
};

/**
 * How long to wait after this many failures in a row, or after a limit.
 * Random, so that everyone doesn't come back at the same moment.
 */
export function waitBeforeRetry(failures: number, limited: boolean): number {
  const { firstRetryMs, longestRetryMs, limitedMs } = SOCKET_TIMES;
  const longest = limited
    ? limitedMs
    : Math.min(longestRetryMs, firstRetryMs * 2 ** failures);
  return longest * (0.5 + Math.random() / 2);
}

/**
 * A socket that opens only when asked to, and drops what it can't send: the
 * next sync carries it, while a queue would go out as a burst. It never opens
 * again by itself, because each try needs a ticket of its own.
 */
export class Socket extends HocuspocusProviderWebsocket {
  constructor() {
    super({
      url: `${API_ORIGIN.replace(/^http/, "ws")}${COLLAB_PATH}`,
      autoConnect: false,
      maxAttempts: 1,
      onClose: () => {
        this.shouldConnect = false;
      },
    });
  }

  override send(message: Uint8Array): void {
    if (this.webSocket?.readyState === WebSocket.OPEN) super.send(message);
  }

  /**
   * Closes the socket and tells the provider at once. The browser reports a
   * socket closed only after minutes when there is no network, and the
   * provider can't sync again before it hears of it.
   */
  drop(): void {
    this.shouldConnect = false;
    if (this.webSocket)
      this.emit("close", { event: { code: 1000, reason: "" } });
  }
}
