import { InjectQueue } from "@nestjs/bullmq";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { Queue } from "bullmq";
import {
  PURGE_IMAGE_CACHE_EVENT,
  PurgeImageCache,
} from "../../images/edge-cache-purger";
import { LADDER_JOB_OPTIONS } from "../retry-ladder";
import { PrismaService } from "../../prisma/prisma.service";
import {
  PROJECT_MADE_PRIVATE_EVENT,
  ProjectMadePrivate,
} from "../../audit/audit-ledger.service";

/** Queues edge cache purges on the retry ladder. */
@Injectable()
export class EdgeCacheListener {
  private readonly logger = new Logger(EdgeCacheListener.name);

  constructor(
    @InjectQueue("maintenance") private maintenanceQueue: Queue,
    private prisma: PrismaService,
  ) {}

  /** A world made private: none of its images may be served from the edge. */
  @OnEvent(PROJECT_MADE_PRIVATE_EVENT)
  async handleMadePrivate({ projectId }: ProjectMadePrivate) {
    try {
      const images = await this.prisma.image.findMany({
        where: { projectId },
        select: { id: true },
      });
      await this.handlePurge({ imageIds: images.map((image) => image.id) });
    } catch (error) {
      this.logger.error(
        `Could not queue the purge of project ${projectId}'s images: ${(error as Error).message}`,
      );
    }
  }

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
