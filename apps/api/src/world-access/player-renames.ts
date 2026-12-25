import { Injectable } from "@nestjs/common";
import { referenceKey } from "@loreum/references";
import { EntitlementsService } from "../billing/entitlements.service";
import { PrismaService } from "../prisma/prisma.service";
import { RedisThrottlerStorage } from "../throttle/redis-throttler-storage";
import { shownName } from "../projects/story-cutoff";
import {
  assertOwnCharacter,
  hiddenEndsReplaced,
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

  /** Runs a player's change to their character under the limit. */
  async guard<T>(
    viewer: WorldViewer,
    characterSlug: string,
    changes: Record<string, unknown>,
    run: () => Promise<T>,
  ): Promise<T> {
    if (!namesTheCharacter(changes)) return run();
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
    const tested = await this.namesTested(viewer, entityId, changes);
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
    const replaced = await this.hiddenEnds(viewer, entityId, changes);
    try {
      const result = await run();
      if (replaced.length) {
        await this.tellAuthorsOfEnds(viewer, characterSlug, replaced);
      }
      return result;
    } catch (error) {
      if (error instanceof PlayerNameRefused) {
        await this.tellAuthors(viewer, characterSlug, changes);
      }
      throw error;
    }
  }

  /**
   * How many names a change would test: those, compared as links compare
   * them, that differ from the names the player sees on the character. A
   * saved sheet that resends the names it shows tests none. The comparison
   * uses only names the player sees, never secret or hidden ones, so the
   * count can't tell them whether the character has a name secretly.
   */
  private async namesTested(
    viewer: WorldViewer,
    entityId: string,
    changes: Record<string, unknown>,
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
      ].map(referenceKey),
    );
    return new Set(
      namesGiven(changes)
        .map(referenceKey)
        .filter((key) => !seen.has(key)),
    ).size;
  }

  /**
   * The character's names whose stored end the story cutoff hides from the
   * player and which the change gives a new end, as stored before it.
   */
  private async hiddenEnds(
    viewer: WorldViewer,
    entityId: string,
    changes: Record<string, unknown>,
  ) {
    const open = (await viewer.visibility()).hidden?.openNames;
    const ids = open ? hiddenEndsReplaced(changes, open) : [];
    if (!ids.length) return [];
    return this.prisma.entityName.findMany({
      where: { entityId, id: { in: ids } },
      orderBy: { position: "asc" },
      select: {
        name: true,
        endDate: true,
        endDateValue: true,
        endEvent: { select: { name: true } },
      },
    });
  }

  /**
   * A note only the world's owner and Authors/GMs read, written after a
   * player's save replaced ends they couldn't see. The save is accepted like
   * one to a name without an end, so its answer tells the player nothing,
   * and the note keeps the replaced ends for the authors to put back.
   */
  private async tellAuthorsOfEnds(
    viewer: WorldViewer,
    characterSlug: string,
    replaced: Awaited<ReturnType<PlayerRenames["hiddenEnds"]>>,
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
    const ends = replaced
      .map(
        (row) =>
          `“${row.name}” (ended ${row.endEvent?.name ?? row.endDate ?? row.endDateValue})`,
      )
      .join(", ");
    await this.prisma.memberNote.create({
      data: {
        projectId: viewer.project.id,
        authorUserId: null,
        audience: "GM",
        title: "Name end replaced",
        body:
          `${who} set a new end for other names of ${character?.name ?? characterSlug}: ${ends}. ` +
          "Each had an end after the story cutoff, which players can't see, and the new end replaced it. Set the end again if the old one should stand.",
      },
    });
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
