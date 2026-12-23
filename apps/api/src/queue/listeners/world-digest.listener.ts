import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import {
  WORLD_ACTIVITY_EVENT,
  WORLD_RECORD_REVEALED_EVENT,
  type WorldActivity,
  type WorldRecordRevealed,
} from "../../notifications/world-activity";
import { WorldDigests } from "../../notifications/world-digests";

/**
 * Queues emails about activity in worlds. Errors are logged here: the
 * change itself was saved, and nothing else would see them.
 */
@Injectable()
export class WorldDigestListener {
  private readonly logger = new Logger(WorldDigestListener.name);

  constructor(private digests: WorldDigests) {}

  @OnEvent(WORLD_ACTIVITY_EVENT)
  async handleActivity({ projectId }: WorldActivity): Promise<void> {
    await this.logged(projectId, () => this.digests.worldChanged(projectId));
  }

  @OnEvent(WORLD_RECORD_REVEALED_EVENT)
  async handleReveal(reveal: WorldRecordRevealed): Promise<void> {
    await this.logged(reveal.projectId, () =>
      this.digests.recordRevealed(reveal),
    );
  }

  private async logged(
    projectId: string,
    work: () => Promise<void>,
  ): Promise<void> {
    try {
      await work();
    } catch (error) {
      this.logger.error(
        `Could not queue emails about world ${projectId}: ${(error as Error).message}`,
      );
    }
  }
}
