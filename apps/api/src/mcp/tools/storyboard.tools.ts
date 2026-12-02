import { z } from "zod";
import { StoryboardService } from "../../storyboard/storyboard.service";
import { CreatePlotlineDto } from "../../storyboard/dto/create-plotline.dto";
import { CreatePlotPointDto } from "../../storyboard/dto/create-plot-point.dto";
import { UpdatePlotPointDto } from "../../storyboard/dto/update-plot-point.dto";
import { CreateWorkDto } from "../../storyboard/dto/create-work.dto";
import { CreateChapterDto } from "../../storyboard/dto/create-chapter.dto";
import { CreateSceneDto } from "../../storyboard/dto/create-scene.dto";
import { UpdateSceneDto } from "../../storyboard/dto/update-scene.dto";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import { ToolRegistrar, idArg, slugArg } from "../tool-utils";
import { SCENE_DRAFT_STATUSES } from "../../storyboard/dto/scene-draft-status";
import { pageOfText } from "../../storyboard/manuscript-page";

// One page of manuscript per call keeps responses well inside client limits;
// a long scene is read in several calls using nextOffset.
const MANUSCRIPT_PAGE_DEFAULT = 20_000;
const MANUSCRIPT_PAGE_MAX = 50_000;
const MANUSCRIPT_WRITE_MAX = 100_000;

const draftStatusArg = z
  .enum(SCENE_DRAFT_STATUSES)
  .describe(
    "How far the scene's prose has come: outline, drafting, revising, or final",
  );

const WORK_STATUS = [
  "concept",
  "outlining",
  "drafting",
  "revision",
  "complete",
] as const;

export function registerStoryboardTools(
  reg: ToolRegistrar,
  ctx: McpAuthContext,
  storyboard: StoryboardService,
) {
  // ── Read ──

  reg.tool(
    "get_storyboard",
    {
      title: "Get storyboard overview",
      description:
        "The narrative structure of the world: plotlines (thematic arcs with plot points) and works (books/scripts/campaigns) with their chapters and scene counts. Drill in with get_plotline, get_work, and list_scenes.",
      access: "read",
      input: z.object({}),
    },
    async () => storyboard.getOverview(ctx.projectId),
  );

  reg.tool(
    "get_plotline",
    {
      title: "Get plotline",
      description:
        "One plotline with its ordered plot points (beats), each linked to scenes, timeline events, and entities where set.",
      access: "read",
      input: z.object({ plotlineSlug: slugArg("plotline") }),
    },
    async ({ plotlineSlug }) =>
      storyboard.findPlotlineBySlug(ctx.projectId, plotlineSlug),
  );

  reg.tool(
    "get_work",
    {
      title: "Get work",
      description:
        "One work (book, script, campaign) with synopsis, status, and ordered chapters, with word counts per chapter and for the whole work. Use list_scenes with a chapter id to read the scenes.",
      access: "read",
      input: z.object({ workSlug: slugArg("work") }),
    },
    async ({ workSlug }) => storyboard.findWorkBySlug(ctx.projectId, workSlug),
  );

  reg.tool(
    "list_scenes",
    {
      title: "List scenes in a chapter",
      description:
        "Ordered scenes of a chapter with their outline (description, POV/characters, location, plotline, timeline event), draft status, and word count. The prose itself is left out to keep this small; read it with get_scene_manuscript.",
      access: "read",
      input: z.object({ chapterId: idArg("chapter (from get_work)") }),
    },
    async ({ chapterId }) =>
      storyboard.findScenesByChapter(ctx.projectId, chapterId),
  );

  reg.tool(
    "get_scene_manuscript",
    {
      title: "Read a scene's manuscript",
      description:
        "The prose of one scene (Markdown), a page at a time. A page ends at a paragraph or word break near maxCharacters; while the result has a nextOffset, call again with offset=nextOffset for the rest (the last page has none). Also returns the previous and next scene ids in the work's reading order, so a whole work can be read scene by scene.",
      access: "read",
      input: z.object({
        sceneId: idArg("scene (from list_scenes)"),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Character offset to start from (default 0)"),
        maxCharacters: z
          .number()
          .int()
          .min(1000)
          .max(MANUSCRIPT_PAGE_MAX)
          .optional()
          .describe(
            `Page size in characters (default ${MANUSCRIPT_PAGE_DEFAULT})`,
          ),
      }),
    },
    async ({ sceneId, offset, maxCharacters }) => {
      const scene = await storyboard.findSceneById(ctx.projectId, sceneId);
      const page = pageOfText(
        scene.content ?? "",
        offset ?? 0,
        maxCharacters ?? MANUSCRIPT_PAGE_DEFAULT,
      );
      return {
        sceneId: scene.id,
        title: scene.title,
        chapter: { id: scene.chapter.id, title: scene.chapter.title },
        work: {
          slug: scene.chapter.work.slug,
          title: scene.chapter.work.title,
        },
        draftStatus: scene.draftStatus,
        wordCount: scene.wordCount,
        totalCharacters: page.total,
        offset: page.offset,
        text: page.text,
        nextOffset: page.nextOffset,
        previousSceneId: scene.previousScene?.id ?? null,
        nextSceneId: scene.nextScene?.id ?? null,
      };
    },
  );

  // ── Write ──

  reg.tool(
    "create_plotline",
    {
      title: "Create plotline",
      description:
        "Create a plotline (story arc). Nest it under another with parentPlotlineSlug for subplots.",
      access: "write",
      references: "Plotline",
      input: z.object({
        name: z.string().min(1).max(200),
        description: z.string().optional(),
        thematicStatement: z
          .string()
          .optional()
          .describe("What the arc is really about"),
        parentPlotlineSlug: z.string().optional(),
      }),
    },
    async (input) =>
      storyboard.createPlotline(
        ctx.projectId,
        input as CreatePlotlineDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "create_plot_point",
    {
      title: "Create plot point",
      description:
        "Add a beat to a plotline at a sequence position. Optionally link a scene, timeline event, or focal entity.",
      access: "write",
      references: "PlotPoint",
      input: z.object({
        plotlineSlug: slugArg("plotline"),
        title: z.string().min(1).max(200),
        sequenceNumber: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "Position within the plotline (1, 2, 3…); defaults to after the last point",
          ),
        description: z.string().optional(),
        label: z
          .string()
          .max(100)
          .optional()
          .describe("Structural label, e.g. 'inciting incident', 'midpoint'"),
        sceneId: z.string().optional(),
        timelineEventId: z.string().optional(),
        entitySlugs: z
          .array(z.string())
          .max(50)
          .optional()
          .describe("Entity slugs involved in this beat"),
      }),
    },
    async ({ plotlineSlug, ...dto }) =>
      storyboard.createPlotPoint(
        ctx.projectId,
        plotlineSlug,
        dto as CreatePlotPointDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "update_plot_point",
    {
      title: "Update plot point",
      description:
        "Partially update a plot point. Pass null for sceneId/timelineEventId to unlink.",
      access: "write",
      references: "PlotPoint",
      idempotent: true,
      input: z.object({
        plotPointId: idArg("plot point"),
        title: z.string().min(1).max(200).optional(),
        description: z.string().optional(),
        label: z.string().max(100).optional(),
        sequenceNumber: z.number().int().min(0).optional(),
        sceneId: z.string().nullable().optional(),
        timelineEventId: z.string().nullable().optional(),
        entitySlugs: z
          .array(z.string())
          .max(50)
          .optional()
          .describe("Replaces the entity set when provided"),
      }),
    },
    async ({ plotPointId, ...dto }) =>
      storyboard.updatePlotPoint(
        ctx.projectId,
        plotPointId,
        dto as UpdatePlotPointDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "create_work",
    {
      title: "Create work",
      description:
        "Create a work: a book, screenplay, campaign, or other container for chapters and scenes.",
      access: "write",
      references: "Work",
      input: z.object({
        title: z.string().min(1).max(200),
        synopsis: z.string().optional(),
        status: z.enum(WORK_STATUS).optional(),
        chronologicalOrder: z
          .number()
          .int()
          .optional()
          .describe(
            "Order in the world's timeline (default: after existing works)",
          ),
        releaseOrder: z
          .number()
          .int()
          .optional()
          .describe("Publication order (default: after existing works)"),
      }),
    },
    async (input) => {
      const works = await storyboard.findAllWorks(ctx.projectId);
      const next = works.length + 1;
      return storyboard.createWork(
        ctx.projectId,
        {
          ...input,
          chronologicalOrder: input.chronologicalOrder ?? next,
          releaseOrder: input.releaseOrder ?? next,
        } as CreateWorkDto,
        auditContextFromMcp(ctx),
      );
    },
  );

  reg.tool(
    "create_chapter",
    {
      title: "Create chapter",
      description:
        "Add a chapter to a work. sequenceNumber defaults to the end.",
      access: "write",
      references: "Chapter",
      input: z.object({
        workSlug: slugArg("work"),
        title: z.string().min(1).max(200),
        sequenceNumber: z.number().int().min(0).optional(),
        notes: z.string().optional(),
      }),
    },
    async ({ workSlug, ...dto }) => {
      const work = await storyboard.findWorkBySlug(ctx.projectId, workSlug);
      const sequenceNumber =
        dto.sequenceNumber ?? (work.chapters.at(-1)?.sequenceNumber ?? 0) + 1;
      return storyboard.createChapter(
        ctx.projectId,
        workSlug,
        {
          ...dto,
          sequenceNumber,
        } as CreateChapterDto,
        auditContextFromMcp(ctx),
      );
    },
  );

  reg.tool(
    "create_scene",
    {
      title: "Create scene",
      description:
        "Add a scene to a chapter with optional narrative content, POV character, location, plotline, and timeline event. sequenceNumber defaults to the end of the chapter.",
      access: "write",
      references: "Scene",
      input: z.object({
        chapterId: idArg("chapter (from get_work)"),
        title: z.string().max(200).optional(),
        sequenceNumber: z.number().int().min(0).optional(),
        description: z
          .string()
          .optional()
          .describe("Short summary of what happens"),
        content: z
          .string()
          .max(MANUSCRIPT_WRITE_MAX)
          .optional()
          .describe(
            "The scene's prose (Markdown). Add longer prose afterwards with write_scene_manuscript in append mode.",
          ),
        draftStatus: draftStatusArg.optional(),
        plotlineSlug: z.string().optional(),
        povCharacterSlug: z
          .string()
          .optional()
          .describe("Slug of the point-of-view character"),
        locationSlug: z.string().optional(),
        timelineEventId: z.string().optional(),
      }),
    },
    async (input) => {
      const scenes = await storyboard.findScenesByChapter(
        ctx.projectId,
        input.chapterId,
      );
      const sequenceNumber =
        input.sequenceNumber ?? (scenes.at(-1)?.sequenceNumber ?? 0) + 1;
      return storyboard.createScene(
        ctx.projectId,
        {
          ...input,
          sequenceNumber,
        } as CreateSceneDto,
        auditContextFromMcp(ctx),
      );
    },
  );

  reg.tool(
    "update_scene",
    {
      title: "Update scene",
      description:
        "Partially update a scene's outline and draft status. Passing content replaces the whole prose; prefer write_scene_manuscript for prose. Pass null to unlink plotline/POV/location/event.",
      access: "write",
      references: "Scene",
      idempotent: true,
      input: z.object({
        sceneId: idArg("scene"),
        title: z.string().max(200).nullable().optional(),
        sequenceNumber: z.number().int().min(0).optional(),
        description: z.string().nullable().optional(),
        content: z.string().max(MANUSCRIPT_WRITE_MAX).nullable().optional(),
        draftStatus: draftStatusArg.optional(),
        plotlineSlug: z.string().nullable().optional(),
        povCharacterSlug: z.string().nullable().optional(),
        locationSlug: z.string().nullable().optional(),
        timelineEventId: z.string().nullable().optional(),
      }),
    },
    async ({ sceneId, ...dto }) =>
      storyboard.updateScene(
        ctx.projectId,
        sceneId,
        dto as UpdateSceneDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "write_scene_manuscript",
    {
      title: "Write a scene's manuscript",
      description:
        'Write the prose of one scene (Markdown). Mode "replace" swaps the whole text, so read it first with get_scene_manuscript; mode "append" adds paragraphs to the end, for drafting a long scene in several calls. Each call is one undoable entry in the project history. Returns the new word count, not the text.',
      access: "write",
      destructive: true,
      references: "Scene",
      input: z.object({
        sceneId: idArg("scene"),
        content: z.string().min(1).max(MANUSCRIPT_WRITE_MAX),
        mode: z.enum(["replace", "append"]).default("replace"),
        draftStatus: draftStatusArg.optional(),
      }),
    },
    async ({ sceneId, content, mode, draftStatus }) =>
      storyboard.writeManuscript(
        ctx.projectId,
        sceneId,
        { content, mode, draftStatus },
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "reorder_chapters",
    {
      title: "Reorder chapters",
      description:
        "Put a work's chapters in a new order. Send every chapter id of the work (from get_work) in the order you want; the change is one undoable entry in the project history.",
      access: "write",
      idempotent: true,
      input: z.object({
        workSlug: slugArg("work"),
        chapterIds: z.array(z.string()).min(1).max(5000),
      }),
    },
    async ({ workSlug, chapterIds }) =>
      storyboard.reorderChapters(
        ctx.projectId,
        workSlug,
        chapterIds,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "reorder_scenes",
    {
      title: "Reorder or move scenes",
      description:
        "Set the complete scene order of one chapter. Include every scene already in the chapter; including a scene id from another chapter of the same work moves that scene here. One undoable entry in the project history.",
      access: "write",
      idempotent: true,
      input: z.object({
        chapterId: idArg("chapter (from get_work)"),
        sceneIds: z.array(z.string()).max(5000),
      }),
    },
    async ({ chapterId, sceneIds }) =>
      storyboard.reorderScenes(
        ctx.projectId,
        chapterId,
        sceneIds,
        auditContextFromMcp(ctx),
      ),
  );

  reg.tool(
    "reorder_plot_points",
    {
      title: "Reorder plot points",
      description:
        "Put a plotline's plot points in a new order. Send every plot point id of the plotline (from get_plotline) in the order you want; one undoable entry in the project history.",
      access: "write",
      idempotent: true,
      input: z.object({
        plotlineSlug: slugArg("plotline"),
        plotPointIds: z.array(z.string()).min(1).max(5000),
      }),
    },
    async ({ plotlineSlug, plotPointIds }) =>
      storyboard.reorderPlotPoints(
        ctx.projectId,
        plotlineSlug,
        plotPointIds,
        auditContextFromMcp(ctx),
      ),
  );
}
