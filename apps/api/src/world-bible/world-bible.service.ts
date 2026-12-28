import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { parseReferences } from "@loreum/references";
import {
  WORLD_KIND_RULES,
  type ReferenceResolutions,
  type WorldBible,
  type WorldBibleAudience,
  type WorldBibleChapter,
  type WorldBiblePictures,
} from "@loreum/types";
import type { Project } from "../../generated/prisma/client";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";
import {
  MAX_RESOLVE,
  ReferencesService,
} from "../references/references.service";
import { timelineMode } from "../timeline/era-calendar";
import { PUBLIC_READER, Visibility } from "../world-access/visibility";
import { WorldAccessService } from "../world-access/world-access.service";
import {
  contentsOfOutline,
  loadOutline,
  type BibleRecordKind,
  type OutlineChapter,
} from "./bible-outline";
import { BibleRecords } from "./bible-records";

const STORY_KINDS: ReadonlySet<BibleRecordKind> = new Set(["plotline", "work"]);

/*
 * The world as one document to print. The reader's Visibility decides what
 * is in it: the queries leave out what it hides, every row passes through
 * redact before it is given its shape, and so does the finished chapter. An
 * author who makes a copy for others gets it by their rules here, since the
 * response interceptor applies only the author's own.
 */

/**
 * Records in one part. A browser lays out a few hundred at once without
 * trouble, and fewer when each brings its whole gallery.
 */
export const RECORDS_PER_PART = 250;
export const RECORDS_PER_PART_WITH_GALLERIES = 60;

export interface BibleOptions {
  /** Null when the reader makes their own copy as a player. */
  audience: WorldBibleAudience | null;
  reader: Visibility;
  without?: string;
  pictures?: WorldBiblePictures;
  part?: number;
}

@Injectable()
export class WorldBibleService {
  constructor(
    private prisma: PrismaService,
    private config: AppConfig,
    private worldAccess: WorldAccessService,
    private references: ReferencesService,
    private records: BibleRecords,
  ) {}

  /**
   * What an audience may see. A player here is one who has just joined: they
   * know what was revealed to all players, and have no character.
   */
  readerFor(
    projectId: string,
    audience: WorldBibleAudience,
  ): Promise<Visibility> {
    if (audience === "authors") return Promise.resolve(Visibility.all());
    if (audience === "public") {
      return Visibility.load(this.prisma, projectId, PUBLIC_READER);
    }
    return this.worldAccess.visibilityFor(projectId, {
      role: "PLAYER",
      isAdmin: false,
      member: null,
    });
  }

  async build(project: Project, options: BibleOptions): Promise<WorldBible> {
    const { reader, audience } = options;
    const without = new Set(
      (options.without ?? "").split(",").map((key) => key.trim()),
    );
    const pictures = options.pictures ?? "main";
    const all = await loadOutline(this.prisma, project.id, reader, {
      mode: timelineMode(project.timelineMode),
      hasQuests:
        this.config.quests.enabled && WORLD_KIND_RULES[project.kind].hasQuests,
    });
    const outline = all.filter((chapter) => !without.has(chapter.key));
    const total = outline.reduce((sum, { ids }) => sum + ids.length, 0);
    const size =
      pictures === "all" ? RECORDS_PER_PART_WITH_GALLERIES : RECORDS_PER_PART;
    const parts = Math.max(1, Math.ceil(total / size));
    const part = Math.min(options.part ?? 1, parts);

    // Players read the story as the public does: what was revealed to one of
    // them is in their bible, and not as part of a scene or plot point.
    const storyReader =
      reader.audience === "player" && reader.readsStoryboard
        ? await Visibility.load(this.prisma, project.id, PUBLIC_READER)
        : reader;
    const chapters: WorldBibleChapter[] = [];
    for (const chapter of slice(outline, (part - 1) * size, part * size)) {
      chapters.push({
        title: chapter.title,
        records: await this.records.load(project, chapter, {
          reader: STORY_KINDS.has(chapter.kind) ? storyReader : reader,
          pictures,
          without,
        }),
      });
    }
    const shown = await reader.redact(chapters);

    let before = 0;
    return {
      world: { name: project.name, description: project.description },
      audience,
      until: (audience && reader.hidden?.label) || null,
      available: contentsOfOutline(all),
      total,
      part,
      parts,
      contents: contentsHash(outline, size),
      outline: outline.map(({ title, ids }) => {
        const firstPart = Math.floor(before / size) + 1;
        before += ids.length;
        return {
          title,
          count: ids.length,
          firstPart,
          lastPart: Math.ceil(before / size),
        };
      }),
      chapters: shown,
      references: await this.referencesIn(project.id, shown, reader),
    };
  }

  /**
   * What the chapters' texts refer to, for records that are in the chapters.
   * A reference to anything else is left out and reads as plain text.
   */
  private async referencesIn(
    projectId: string,
    chapters: WorldBibleChapter[],
    reader: Visibility,
  ): Promise<ReferenceResolutions> {
    const records = chapters.flatMap((chapter) => chapter.records);
    const printed = new Set(records.map((record) => record.id));
    const targets = [
      ...new Set(
        stringsIn(records).flatMap((text) =>
          text.includes("[[")
            ? parseReferences(text).map((reference) => reference.target)
            : [],
        ),
      ),
    ];
    const found: ReferenceResolutions = {};
    for (let at = 0; at < targets.length; at += MAX_RESOLVE) {
      const resolved = await this.references.resolve(
        projectId,
        targets.slice(at, at + MAX_RESOLVE),
        reader,
      );
      for (const [target, resolution] of Object.entries(resolved)) {
        if (
          resolution.status === "resolved" &&
          printed.has(resolution.target.id)
        ) {
          found[target] = resolution;
        }
      }
    }
    return reader.redact(found);
  }
}

/**
 * Stands for which records the parts hold and in what order. Parts are cut by
 * position, so two parts fit together only when they were cut from the same
 * list; otherwise a record could be in both or in neither.
 */
function contentsHash(
  outline: readonly OutlineChapter[],
  size: number,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([size, outline.map(({ title, ids }) => [title, ids])]),
    )
    .digest("base64url")
    .slice(0, 22);
}

/** The records from `from` to `to`, counted through all chapters. */
function slice(
  outline: readonly OutlineChapter[],
  from: number,
  to: number,
): OutlineChapter[] {
  let before = 0;
  return outline.flatMap((chapter) => {
    const start = before;
    before += chapter.ids.length;
    const ids = chapter.ids.slice(
      Math.max(0, from - start),
      Math.max(0, to - start),
    );
    return ids.length ? [{ ...chapter, ids }] : [];
  });
}

function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap(stringsIn);
}
