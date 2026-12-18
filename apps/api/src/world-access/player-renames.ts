import { Injectable } from "@nestjs/common";
import { referenceKey } from "@loreum/references";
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
 * Names a player's writes may test in a world per hour. Every name a write
 * would check against the world's other records counts, accepted or
 * refused, since an accepted name also tells the player that no record has
 * it. Setting up a character takes a name and a handful of other names,
 * with a retry or two; 30 leaves room for that and for renaming during
 * play, and holds guessing to 30 names an hour.
 */
export const PLAYER_NAMES_TESTED_PER_HOUR = 30;

/**
 * Bounds what a player learns from the names they give their character
 * (see assertNamesFree). Before a write runs, every name it would test (a
 * name the character doesn't already have) is counted against the
 * player's limit in that world, in one atomic step in the rate limiter's
 * storage, so parallel writes can't pass the limit together. A write that
 * would pass it is refused with the same answer as a taken name, without
 * looking at the names. Each refused name is written as a note for the
 * world's Authors/GMs, which the player can't read. Like the request
 * limits, the count allows everything while Redis is unavailable.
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
    const tested = await this.namesTested(
      viewer.project.id,
      characterSlug,
      changes,
    );
    if (
      tested > 0 &&
      !(await this.limits.reserve(
        `${viewer.project.id}:${viewer.principal.userId}`,
        tested,
        HOUR_MS,
        PLAYER_NAMES_TESTED_PER_HOUR,
        THROTTLER,
      ))
    ) {
      throw new PlayerNameRefused();
    }
    try {
      return await run();
    } catch (error) {
      if (error instanceof PlayerNameRefused) {
        await this.tellAuthors(viewer, characterSlug, changes);
      }
      throw error;
    }
  }

  /**
   * How many names a change would test: those, compared as links compare
   * them, that the character doesn't already have. A saved sheet that
   * repeats the character's names tests none.
   */
  private async namesTested(
    projectId: string,
    characterSlug: string,
    changes: Record<string, unknown>,
  ): Promise<number> {
    const character = await this.prisma.entity.findUnique({
      where: { projectId_slug: { projectId, slug: characterSlug } },
      select: { name: true, names: { select: { name: true } } },
    });
    const own = new Set(
      character
        ? [character.name, ...character.names.map((n) => n.name)].map(
            referenceKey,
          )
        : [],
    );
    return new Set(
      namesGiven(changes)
        .map(referenceKey)
        .filter((key) => !own.has(key)),
    ).size;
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
          "Another record can be linked by that name, so Loreum refused it.",
      },
    });
  }
}
