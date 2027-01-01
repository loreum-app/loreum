import { createHash } from "crypto";
import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { EntitiesService } from "../entities/entities.service";
import { FamilyTreeService } from "../family-tree/family-tree.service";
import { GalaxyService } from "../galaxy/galaxy.service";
import { LoreService } from "../lore/lore.service";
import { RelationshipsService } from "../relationships/relationships.service";
import { TreeLayoutsService } from "../relationships/tree-layouts.service";
import { ReaderStoryService } from "../storyboard/reader-story.service";
import { statusCalendarOf } from "../timeline/era-calendar";
import { ErasService } from "../timeline/eras.service";
import { TimelineService } from "../timeline/timeline.service";
import { WorldAccessService } from "../world-access/world-access.service";
import type { WorldViewer } from "../world-access/world-viewer";
import type { Page } from "./room";

/** Reads a page as one player sees it, to find out whether it changed. */
@Injectable()
export class PageViews {
  constructor(
    private readonly worldAccess: WorldAccessService,
    private readonly entities: EntitiesService,
    private readonly lore: LoreService,
    private readonly timeline: TimelineService,
    private readonly eras: ErasService,
    private readonly relationships: RelationshipsService,
    private readonly treeLayouts: TreeLayoutsService,
    private readonly galaxy: GalaxyService,
    private readonly familyTree: FamilyTreeService,
    private readonly story: ReaderStoryService,
  ) {}

  /**
   * A digest of what the person may read on the page now, or null when they
   * can't open it: it doesn't exist, it is hidden from them, or they have no
   * role in the world. The three look the same.
   */
  async digest(
    projectId: string,
    userId: string,
    page: Page,
  ): Promise<string | null> {
    try {
      const viewer = await this.worldAccess.resolveById(
        projectId,
        { userId },
        "read",
      );
      return await this.digestFor(viewer, page);
    } catch (error) {
      if (error instanceof ForbiddenException) return null;
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  }

  /** The same for a viewer whose access was checked. */
  async digestFor(viewer: WorldViewer, page: Page): Promise<string | null> {
    try {
      const visibility = await viewer.visibility();
      const shown = await visibility.redact(await this.read(viewer, page));
      return createHash("sha256")
        .update(JSON.stringify(shown, asShown))
        .digest("base64");
    } catch (error) {
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  }

  /** What the page's own requests answer, before redaction. */
  private async read(viewer: WorldViewer, page: Page): Promise<unknown> {
    const { project } = viewer;
    const visibility = await viewer.visibility();
    switch (page.kind) {
      case "Entity":
        return this.entities.findByIdWithHub(project.id, page.id!, visibility);
      case "LoreArticle":
        return this.lore.findById(project.id, page.id!);
      case "Timeline":
        return [
          await this.timeline.findAllByProject(project.id, {}, visibility),
          await this.eras.findAllByProject(project.id, visibility),
          // Its weeks, seasons, and moons change no date.
          statusCalendarOf(project),
        ];
      case "Relationships":
        return [
          await this.relationships.findAllByProject(project.id, {}, visibility),
          await this.galaxy.build(project, visibility),
          await this.familyTree.build(project, visibility),
          await this.treeLayouts.findAll(project.id, visibility),
        ];
      case "Storyboard":
        return this.story.overview(project.id, visibility);
      case "Plotline":
        return this.story.plotline(project.id, { id: page.id! }, visibility);
      case "Work":
        return this.story.work(project.id, { id: page.id! }, visibility);
    }
  }
}

/**
 * The pages that show texts of records other than their own: the storyboard
 * has the descriptions of its plotlines and works, and a work's page the
 * texts of its scenes, once they are published.
 */
const TEXTS_SHOWN: Partial<Record<Page["kind"], readonly string[]>> = {
  Storyboard: ["Plotline", "Work"],
  Work: ["Scene"],
};

/**
 * Whether the page may show a text that is written together of one of these
 * records. Every other answer of PageViews.read has the texts of at most the
 * page's own record: other records come with their names, dates, and
 * summaries, and none of those is such a text (COLLAB_TEXT_FIELDS).
 */
export function showsTextOf(
  page: Page,
  records: readonly { model: string; id: string }[],
): boolean {
  return records.some(
    ({ model, id }) =>
      (model === page.kind && id === page.id) ||
      TEXTS_SHOWN[page.kind]?.includes(model),
  );
}

/**
 * Leaves out what differs without the page showing anything else, because it
 * can come from a part that the player can't see. A record's `updatedAt` moves
 * with every edit, and an empty text reads as null once it holds a hidden
 * section.
 */
function asShown(key: string, value: unknown): unknown {
  if (key === "updatedAt") return undefined;
  return value === "" ? null : value;
}
