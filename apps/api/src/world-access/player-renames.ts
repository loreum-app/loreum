import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { RedisThrottlerStorage } from "../throttle/redis-throttler-storage";
import {
  namesGiven,
  namesTheCharacter,
  PlayerNameRefused,
} from "./player-edits";
import type { WorldViewer } from "./world-viewer";

const HOUR_MS = 60 * 60 * 1000;
const THROTTLER = "player-renames";
/**
 * Refused names a player may try in a world per hour before every rename
 * is refused for an hour. A refusal tells the player that some record has
 * the name (see assertNamesFree), so each one is a guess at a hidden name.
 * A player who picks a taken name by accident needs one or two tries; ten
 * leaves room for that and holds guessing to about ten names every two
 * hours.
 */
export const PLAYER_RENAME_REFUSALS_PER_HOUR = 10;

/**
 * Bounds what a player learns from refused names for their character (see
 * assertNamesFree). Refusals are counted per player per world through the
 * rate limiter's storage. Once a player is over the limit, every change
 * that names their character is refused with the same answer, without
 * looking at the name, so the limit itself tells them nothing. Each
 * counted refusal is written as a note for the world's Authors/GMs, which
 * the player can't read. Like the request limits, the count allows
 * everything while Redis is unavailable.
 */
@Injectable()
export class PlayerRenames {
  constructor(
    private prisma: PrismaService,
    private limits: RedisThrottlerStorage,
  ) {}

  /** Runs a player's change to their character under the limit. */
  async guard<T>(
    viewer: WorldViewer,
    characterSlug: string,
    changes: Record<string, unknown>,
    run: () => Promise<T>,
  ): Promise<T> {
    if (!namesTheCharacter(changes)) return run();
    const key = `${viewer.project.id}:${viewer.principal.userId}`;
    if (await this.limits.isBlocked(key, THROTTLER)) {
      throw new PlayerNameRefused();
    }
    try {
      return await run();
    } catch (error) {
      if (error instanceof PlayerNameRefused) {
        const { isBlocked } = await this.limits.increment(
          key,
          HOUR_MS,
          // The storage blocks on the hit after the limit; this blocks on
          // the last refusal allowed.
          PLAYER_RENAME_REFUSALS_PER_HOUR - 1,
          HOUR_MS,
          THROTTLER,
        );
        await this.tellAuthors(viewer, characterSlug, changes, isBlocked);
      }
      throw error;
    }
  }

  /**
   * A note only the world's owner and Authors/GMs read (audience GM, no
   * writer), naming the player and the names they tried. It names no other
   * record.
   */
  private async tellAuthors(
    viewer: WorldViewer,
    characterSlug: string,
    changes: Record<string, unknown>,
    nowBlocked: boolean,
  ) {
    const [player, character] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: viewer.principal.userId },
        select: { name: true, username: true },
      }),
      this.prisma.entity.findUnique({
        where: {
          projectId_slug: { projectId: viewer.project.id, slug: characterSlug },
        },
        select: { name: true },
      }),
    ]);
    const who = player?.name || player?.username || "A player";
    const tried = namesGiven(changes)
      .map((name) => `“${name}”`)
      .join(", ");
    await this.prisma.memberNote.create({
      data: {
        projectId: viewer.project.id,
        authorUserId: null,
        audience: "GM",
        title: "Refused character name",
        body:
          `${who} tried to name ${character?.name ?? characterSlug} ${tried}. ` +
          "Another record can be linked by that name, so Loreum refused it." +
          (nowBlocked
            ? ` That is ${PLAYER_RENAME_REFUSALS_PER_HOUR} refused names within an hour, so every rename they try is refused for the next hour.`
            : ""),
      },
    });
  }
}
