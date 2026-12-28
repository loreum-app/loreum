import { NotFoundException } from "@nestjs/common";
import { z } from "zod";
import type { ReaderStoryService } from "../../storyboard/reader-story.service";
import type { McpAuthContext } from "../../oauth/oauth.types";
import { idArg, slugArg, type ToolRegistrar } from "../tool-utils";
import { manuscriptPage, manuscriptPageArgs } from "./storyboard.tools";

/**
 * The storyboard for a player's connection, while the world lets its players
 * open it. The tools have the names of the authors' tools and answer with
 * what the public wiki shows.
 */
export function registerReaderStoryTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  story: ReaderStoryService,
) {
  reg.tool(
    "get_storyboard",
    {
      title: "Get storyboard overview",
      description:
        "The story as the user may read it: plotlines with their plot points, and works (books, scripts, campaigns) with their chapters and scenes. Read more with get_plotline and get_work.",
      access: "read",
      input: z.object({}),
    },
    async () => story.overview(ctx.projectId, await reg.visibility()),
  );

  reg.tool(
    "get_plotline",
    {
      title: "Get plotline",
      description:
        "One plotline with its plot points in order, each with its entities, location, scene, and timeline event where set.",
      access: "read",
      input: z.object({ plotlineSlug: slugArg("plotline") }),
    },
    async ({ plotlineSlug }) =>
      story.plotline(
        ctx.projectId,
        { slug: plotlineSlug },
        await reg.visibility(),
      ),
  );

  reg.tool(
    "get_work",
    {
      title: "Get work",
      description:
        "One work with its synopsis, and its chapters and scenes in order: each scene's summary, characters, locations, plotlines, and timeline event. When publishManuscript is true, read a scene's text with get_scene_manuscript.",
      access: "read",
      input: z.object({ workSlug: slugArg("work") }),
    },
    async ({ workSlug }) =>
      story.work(ctx.projectId, { slug: workSlug }, await reg.visibility(), {
        textOf: [],
      }),
  );

  reg.tool(
    "get_scene_manuscript",
    {
      title: "Read a scene's manuscript",
      description:
        "The text of one scene (Markdown) of a work that publishes its manuscript, a page at a time. While the result has a nextOffset, call again with offset=nextOffset for the rest. Also returns the previous and next scene ids in the work's reading order.",
      access: "read",
      input: z.object({
        sceneId: idArg("scene (from get_work)"),
        ...manuscriptPageArgs,
      }),
    },
    async ({ sceneId, ...pageArgs }) => {
      const scene = await story.scene(
        ctx.projectId,
        sceneId,
        await reg.visibility(),
      );
      const { work } = scene.chapter;
      if (!work.publishManuscript) {
        throw new NotFoundException(
          "This work's manuscript isn't published. get_work has its scene summaries.",
        );
      }
      const page = manuscriptPage(scene.content, pageArgs);
      return {
        sceneId: scene.id,
        title: scene.title,
        chapter: { id: scene.chapter.id, title: scene.chapter.title },
        work: { slug: work.slug, title: work.title },
        wordCount: scene.wordCount ?? 0,
        totalCharacters: page.total,
        offset: page.offset,
        text: page.text,
        nextOffset: page.nextOffset,
        previousSceneId: scene.previousSceneId,
        nextSceneId: scene.nextSceneId,
      };
    },
  );
}
