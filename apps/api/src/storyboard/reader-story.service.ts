import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import {
  PublicWikiService,
  type StoryAddress,
} from "../projects/public-wiki.service";
import {
  NOT_FOUND_FOR_READERS,
  PUBLIC_READER,
  Visibility,
} from "../world-access/visibility";

type WorkPage = Awaited<ReturnType<PublicWikiService["workOf"]>>;
type StoryChapter = WorkPage["chapters"][number];
/** `content` and `wordCount` are there only when the work is published. */
type StoryScene = StoryChapter["scenes"][number] & {
  content?: string | null;
  wordCount?: number;
};

/**
 * The storyboard as a world's players and readers read it in the workspace,
 * while the world lets them (`playersSeeStoryboard`): what the public wiki
 * shows, whether or not the world is published. It is read and redacted as
 * the wiki's own pages are, so something revealed to one player shows here
 * no more than it does there.
 */
@Injectable()
export class ReaderStoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wiki: PublicWikiService,
  ) {}

  overview(projectId: string, reader: Visibility) {
    return this.asPublic(projectId, reader, () =>
      this.wiki.storyboardOf(projectId),
    );
  }

  plotline(projectId: string, address: StoryAddress, reader: Visibility) {
    return this.asPublic(projectId, reader, () =>
      this.wiki.plotlineOf(projectId, address),
    );
  }

  /** With `textOf`, only these scenes come with their published text. */
  work(
    projectId: string,
    address: StoryAddress,
    reader: Visibility,
    options?: { textOf?: readonly string[] },
  ) {
    return this.asPublic(projectId, reader, () =>
      this.wiki.workOf(projectId, address, options),
    );
  }

  /**
   * One scene as its work's page shows it, with where it is in the work.
   */
  async scene(projectId: string, sceneId: string, reader: Visibility) {
    const stored = await this.prisma.scene.findFirst({
      where: { id: sceneId, projectId },
      select: { chapter: { select: { workId: true } } },
    });
    if (!stored) throw new NotFoundException(NOT_FOUND_FOR_READERS);
    const { chapters, ...work } = await this.work(
      projectId,
      { id: stored.chapter.workId },
      reader,
      { textOf: [sceneId] },
    );
    const scenes = chapters.flatMap((chapter) =>
      chapter.scenes.map(
        (scene): { scene: StoryScene; chapter: StoryChapter } => ({
          scene,
          chapter,
        }),
      ),
    );
    const at = scenes.findIndex(({ scene }) => scene.id === sceneId);
    const found = scenes[at];
    if (!found) throw new NotFoundException(NOT_FOUND_FOR_READERS);
    return {
      ...found.scene,
      chapter: { id: found.chapter.id, title: found.chapter.title, work },
      previousSceneId: scenes[at - 1]?.scene.id ?? null,
      nextSceneId: scenes[at + 1]?.scene.id ?? null,
    };
  }

  private async asPublic<T>(
    projectId: string,
    reader: Visibility,
    read: () => Promise<T>,
  ): Promise<T> {
    if (!reader.readsStoryboard) {
      throw new NotFoundException(NOT_FOUND_FOR_READERS);
    }
    const [visibility, page] = await Promise.all([
      Visibility.load(this.prisma, projectId, PUBLIC_READER),
      read(),
    ]);
    return visibility.redact(page);
  }
}
