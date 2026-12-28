import { Injectable } from "@nestjs/common";
import { referenceKey } from "@loreum/references";
import { EntitlementsService } from "../billing/entitlements.service";
import { PrismaService } from "../prisma/prisma.service";
import { RedisThrottlerStorage } from "../throttle/redis-throttler-storage";
import { shownName } from "../projects/story-cutoff";
import {
  assertOwnCharacter,
  namesGiven,
  namesTheCharacter,
  PlayerNameRefused,
  PlayerPeriodRefused,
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
 * storage, so parallel writes can't pass the limit together. Before anything
 * is counted, a character the player doesn't play and a world its owner's
 * plan made read-only are refused. A write that would pass the limit is
 * refused with the same answer as a taken name, without looking at the names.
 * Each refused name is written as a note for the world's Authors/GMs, which
 * the player can't read. Like the request limits, the count allows
 * everything while Redis is unavailable.
 */
@Injectable()
export class PlayerRenames {
  constructor(
    private prisma: PrismaService,
    private limits: RedisThrottlerStorage,
    private entitlements: EntitlementsService,
  ) {}

  /**
   * Runs a player's change to their character under the limit. `run` opens
   * its own transaction; a caller that runs the change inside one, which may
   * run more than once, calls admit before it and noteRefusal after it.
   */
  async guard<T>(
    viewer: WorldViewer,
    characterSlug: string,
    changes: Record<string, unknown>,
    run: () => Promise<T>,
  ): Promise<T> {
    await this.admit(viewer, characterSlug, changes);
    try {
      return await run();
    } catch (error) {
      await this.noteRefusal(viewer, characterSlug, changes, error);
      throw error;
    }
  }

  /**
   * Counts the names a change would test against the player's limit, or
   * refuses the change. Call it once per change, outside any transaction:
   * the count stays when a transaction is rolled back. `earlier` are the
   * changes to the same character admitted before this one in the same
   * request, whose names aren't counted again.
   */
  async admit(
    viewer: WorldViewer,
    characterSlug: string,
    changes: Record<string, unknown>,
    earlier: Record<string, unknown>[] = [],
  ): Promise<void> {
    if (!namesTheCharacter(changes)) return;
    // Ownership first: nothing is counted or read for a record the player
    // doesn't play.
    const entityId = await assertOwnCharacter(
      this.prisma,
      viewer,
      characterSlug,
    );
    // The write itself checks this too, but only after the names are tested,
    // which would count them and write the authors a note.
    await this.entitlements.assertProjectWritable(
      this.prisma,
      viewer.project.id,
    );
    const tested = await this.namesTested(viewer, entityId, changes, earlier);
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
  }

  /**
   * Writes the authors a note when an admitted change failed because of a
   * name or its period. Call it once, after the change's transaction was
   * rolled back, or the note is rolled back with it.
   */
  async noteRefusal(
    viewer: WorldViewer,
    characterSlug: string,
    changes: Record<string, unknown>,
    error: unknown,
  ): Promise<void> {
    // A refusal that tested no name, such as an unknown name id, has
    // nothing to tell.
    if (error instanceof PlayerNameRefused && namesGiven(changes).length) {
      await this.tellAuthors(viewer, characterSlug, changes);
    }
    if (error instanceof PlayerPeriodRefused) {
      await this.tellAuthorsOfPeriod(viewer, characterSlug);
    }
  }

  /**
   * How many names a change would test: those, compared as links compare
   * them, that differ from the names the player sees on the character and
   * from the names of the request's earlier changes to it. A
   * saved sheet that resends the names it shows tests none. The comparison
   * uses only names the player sees, never secret or hidden ones, so the
   * count can't tell them whether the character has a name secretly.
   */
  private async namesTested(
    viewer: WorldViewer,
    entityId: string,
    changes: Record<string, unknown>,
    earlier: Record<string, unknown>[],
  ): Promise<number> {
    const visibility = await viewer.visibility();
    const character = await this.prisma.entity.findUniqueOrThrow({
      where: { id: entityId },
      select: {
        id: true,
        name: true,
        names: { select: { id: true, name: true, secret: true } },
      },
    });
    const seen = new Set(
      [
        shownName(visibility.hidden, character),
        ...character.names
          .filter((n) => visibility.shows(n))
          .map((n) => n.name),
        ...earlier.flatMap(namesGiven),
      ].map(referenceKey),
    );
    return new Set(
      namesGiven(changes)
        .map(referenceKey)
        .filter((key) => !seen.has(key)),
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
    const { who, character } = await this.subjects(viewer, characterSlug);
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
          `${who} tried to name ${character} ${tried}. ` +
          "Another record can be linked by that name, so Loreum refused it.",
      },
    });
  }

  /**
   * A note like tellAuthors', for a refused start or end of a name's period.
   * It says no more of the reason than the player was told.
   */
  private async tellAuthorsOfPeriod(
    viewer: WorldViewer,
    characterSlug: string,
  ) {
    const { who, character } = await this.subjects(viewer, characterSlug);
    await this.prisma.memberNote.create({
      data: {
        projectId: viewer.project.id,
        authorUserId: null,
        audience: "GM",
        title: "Refused name period",
        body:
          `${who} tried to change when an other name of ${character} starts or ends. ` +
          "The date or event can't be used for that period, so Loreum refused it.",
      },
    });
  }

  /** The player and the character, as a note names them. */
  private async subjects(viewer: WorldViewer, characterSlug: string) {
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
    return {
      who: player?.name || player?.username || "A player",
      character: character?.name ?? characterSlug,
    };
  }
}
