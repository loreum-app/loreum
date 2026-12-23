import { Injectable, Logger } from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { VARIANT_WIDTHS } from "./image-variants";

/** Event that asks for images' cached responses to be purged. */
export const PURGE_IMAGE_CACHE_EVENT = "images.purge-cache";
export interface PurgeImageCache {
  imageIds: string[];
  /** Purge this long from now instead of at once. */
  delayMs?: number;
}

// Cloudflare accepts up to 30 URLs per purge request outside Enterprise.
const URLS_PER_REQUEST = 30;
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Removes images' responses from Cloudflare's edge cache through its purge
 * API, so an image is no longer served from the cache after its world goes
 * private, it leaves a public gallery, or it is deleted. Every URL an image
 * can be fetched at is purged: the original and each `w` width. Without
 * CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN nothing is purged. Runs as a
 * queue job on the retry ladder, so a failed purge throws and is tried
 * again.
 */
@Injectable()
export class EdgeCachePurger {
  private readonly logger = new Logger(EdgeCachePurger.name);

  constructor(private readonly config: AppConfig) {}

  /** Every URL the images can be requested at. */
  urlsFor(imageIds: string[]): string[] {
    return imageIds.flatMap((id) => {
      const url = this.config.imageUrl(id);
      return [url, ...VARIANT_WIDTHS.map((width) => `${url}?w=${width}`)];
    });
  }

  async purge(imageIds: string[]): Promise<void> {
    const settings = this.config.cloudflarePurge;
    if (!settings) {
      this.logger.log(
        `Skipped purging ${imageIds.length} images from the edge cache: CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN are not set`,
      );
      return;
    }
    const urls = this.urlsFor(imageIds);
    for (let i = 0; i < urls.length; i += URLS_PER_REQUEST) {
      await this.purgeBatch(settings, urls.slice(i, i + URLS_PER_REQUEST));
    }
  }

  private async purgeBatch(
    settings: { zoneId: string; apiToken: string },
    files: string[],
  ) {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${settings.zoneId}/purge_cache`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ files }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    const body = (await response.json().catch(() => null)) as {
      success?: boolean;
    } | null;
    if (!response.ok || body?.success !== true) {
      throw new Error(
        `Cloudflare answered ${response.status} to a cache purge`,
      );
    }
  }
}
