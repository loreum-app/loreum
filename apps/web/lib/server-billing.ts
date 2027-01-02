import type { BillingAvailability } from "@loreum/types";
import { serverApiUrl } from "./wiki-api";

const KEPT_SECONDS = 60;
const PATIENCE_MS = 2_000;

/**
 * Which plans can be bought, for the HTML a page is first sent as. The answer
 * is kept for a minute for all visitors. Null when the API doesn't answer.
 */
export async function readBillingAvailability(): Promise<BillingAvailability | null> {
  try {
    const response = await fetch(`${serverApiUrl()}/billing/availability`, {
      next: { revalidate: KEPT_SECONDS },
      signal: AbortSignal.timeout(PATIENCE_MS),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    return (await response.json()) as BillingAvailability;
  } catch (error) {
    console.error("Couldn't read which plans are on sale:", error);
    return null;
  }
}
