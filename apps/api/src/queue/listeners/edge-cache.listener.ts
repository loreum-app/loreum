import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { Queue } from "bullmq";
import {
  PURGE_IMAGE_CACHE_EVENT,
  PurgeImageCache,
} from "../../images/edge-cache-purger";
import { LADDER_JOB_OPTIONS } from "../retry-ladder";

/** Queues edge cache purges on the retry ladder. */
@Injectable()
export class EdgeCacheListener {
  private readonly logger = new Logger(EdgeCacheListener.name);

  constructor(@InjectQueue("maintenance") private maintenanceQueue: Queue) {}

  @OnEvent(PURGE_IMAGE_CACHE_EVENT)
  async handlePurge(payload: PurgeImageCache) {
    if (payload.imageIds.length === 0) return;
    try {
      await this.maintenanceQueue.add(
        "purge-image-cache",
        payload,
        LADDER_JOB_OPTIONS,
      );
    } catch (error) {
      this.logger.error(
        `Could not queue a purge of ${payload.imageIds.length} images: ${(error as Error).message}`,
      );
    }
  }
}
