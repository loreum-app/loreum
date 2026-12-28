import { z } from "zod";
import {
  BUILT_IN_PLOT_STRUCTURE_KEYS,
  PLOT_STRUCTURE_LIMITS,
} from "@loreum/types";
import { StoryboardService } from "../../storyboard/storyboard.service";
import { PlotStructuresService } from "../../storyboard/plot-structures.service";
import { CreatePlotlineDto } from "../../storyboard/dto/create-plotline.dto";
import { UpdatePlotlineDto } from "../../storyboard/dto/update-plotline.dto";
import { CreatePlotPointDto } from "../../storyboard/dto/create-plot-point.dto";
import { UpdatePlotPointDto } from "../../storyboard/dto/update-plot-point.dto";
import { CreateWorkDto } from "../../storyboard/dto/create-work.dto";
import { UpdateWorkDto } from "../../storyboard/dto/update-work.dto";
import { CreateChapterDto } from "../../storyboard/dto/create-chapter.dto";
import { UpdateChapterDto } from "../../storyboard/dto/update-chapter.dto";
import { CreateSceneDto } from "../../storyboard/dto/create-scene.dto";
import { UpdateSceneDto } from "../../storyboard/dto/update-scene.dto";
import { McpAuthContext } from "../../oauth/oauth.types";
import { auditContextFromMcp } from "../../audit/audit.types";
import {
  ToolRegistrar,
  baseContentHashArg,
  expectedTexts,
  idArg,
  shownTextsArg,
  slugArg,
  textResult,
} from "../tool-utils";
import { WORK_FORMATS } from "../../storyboard/dto/work-format";
import { SCENE_DRAFT_STATUSES } from "../../storyboard/dto/scene-draft-status";
import { pageOfText } from "../../storyboard/manuscript-page";
import { PROSE_MAX } from "../../common/prose-limits";

// One page of manuscript per call keeps responses well inside client limits;
// a long scene is read in several calls using nextOffset.
const MANUSCRIPT_PAGE_DEFAULT = 20_000;
const MANUSCRIPT_PAGE_MAX = 50_000;

/** Which page of a scene's text a tool reads. */
export const manuscriptPageArgs = {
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
    .describe(`Page size in characters (default ${MANUSCRIPT_PAGE_DEFAULT})`),
};

export function manuscriptPage(
  text: string | null | undefined,
  { offset, maxCharacters }: { offset?: number; maxCharacters?: number },
) {
  return pageOfText(
    text ?? "",
    offset ?? 0,
    maxCharacters ?? MANUSCRIPT_PAGE_DEFAULT,
  );
}

const draftStatusArg = z
  .enum(SCENE_DRAFT_STATUSES)
  .describe(
    "How far the scene's prose has come: outline, drafting, revising, or final",
  );

const workFormatArg = z
  .enum(WORK_FORMATS)
  .optional()
  .describe(
    "What the work is, which names its parts (chapter records) in the app: NOVEL (chapters), FILM (acts), TV_SEASON (episodes), GAME (missions), or CAMPAIGN (adventures). Changing it keeps the outline and the writing.",
  );

const guidanceArg = z
  .string()
  .max(PLOT_STRUCTURE_LIMITS.guidance)
  .nullable()
  .optional()
  .describe(
    "What the beat is for, as plain text for the writer; what happens in the story goes in description. Players and the public wiki never see it.",
  );

const targetPositionArg = z
  .number()
  .min(0)
  .max(1)
  .nullable()
  .optional()
  .describe(
    "Where the beat usually falls in the story, from 0 (start) to 1 (end); null for a step with no place in it",
  );

const structureDescriptionArg = z
  .string()
  .max(PLOT_STRUCTURE_LIMITS.description)
  .nullable()
  .optional();

const castSlugs = z
  .array(z.string().min(1))
  .max(200)
  .optional()
  .describe(
    "Slugs of the other characters on screen (not the POV character; items such as droids are fine). On update this replaces the scene's non-POV cast; send [] to clear it.",
  );

const addCastSlugs = z
  .array(z.string().min(1))
  .max(200)
  .optional()
  .describe(
    "Slugs to add to the scene's non-POV cast, keeping everyone already in it (for example from castSuggestions). Not with characterSlugs.",
  );

const someSlugs = (description: string) =>
  z.array(z.string().min(1)).max(200).optional().describe(description);

/** Changes to some of a scene's entries, which keep the others. */
const sceneListChanges = {
  removeCharacterSlugs: someSlugs(
    "Slugs to take out of the scene's cast, POV characters included. Not with characterSlugs.",
  ),
  addLocationSlugs: someSlugs(
    "Slugs to add after the scene's locations. Not with locationSlugs or locationSlug.",
  ),
  removeLocationSlugs: someSlugs(
    "Slugs to remove from the scene's locations. When the main one goes, the next becomes the main one. Not with locationSlugs or locationSlug.",
  ),
  addPlotlineSlugs: someSlugs(
    "Slugs to add after the scene's plotlines. Not with plotlineSlugs or plotlineSlug.",
  ),
  removePlotlineSlugs: someSlugs(
    "Slugs to remove from the scene's plotlines. When the main one goes, the next becomes the main one. Not with plotlineSlugs or plotlineSlug.",
  ),
};

const sceneLists = {
  locationSlugs: z
    .array(z.string().min(1))
    .max(50)
    .optional()
    .describe(
      "Every location the scene takes place in, main first (for a scene that moves between places). Replaces them all; [] clears. Not with locationSlug, which sets only the main one.",
    ),
  plotlineSlugs: z
    .array(z.string().min(1))
    .max(50)
    .optional()
    .describe(
      "Every plotline the scene advances, main first. Replaces them all; [] clears. Not with plotlineSlug, which sets only the main one.",
    ),
  povCharacterSlugs: z
    .array(z.string().min(1))
    .max(50)
    .optional()
    .describe(
      "Every POV character, for a scene told from more than one point of view. Replaces them all; [] clears. Not with povCharacterSlug.",
    ),
};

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
  structures: PlotStructuresService,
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
        "One plotline with its ordered plot points (beats), each linked to scenes, timeline events, and entities where set. A plotline started from a structure has its structureName, and its points have guidance (what the beat is for) and targetPosition (where it usually falls, 0 to 1). scenePlace says where a point's scene falls in its work: position is the middle of the scene from 0 to 1, counted in words, or in scenes while the work has no words.",
      access: "read",
      input: z.object({ plotlineSlug: slugArg("plotline") }),
    },
    async ({ plotlineSlug }) =>
      storyboard.findPlotlineBySlug(ctx.projectId, plotlineSlug),
  );

  reg.tool(
    "list_plot_structures",
    {
      title: "List plot structures",
      description:
        "The structures a new plotline can start from, each with its beats in order (name, guidance, and targetPosition, where the beat usually falls from 0 to 1): builtIn, by key (Hero's Journey, Save the Cat, Snowflake Method), and own, the ones made in this world, by id. Start a plotline from one with the story tool's create_plotlines.",
      access: "read",
      input: z.object({}),
    },
    async () => structures.list(ctx.projectId),
  );

  reg.tool(
    "get_work",
    {
      title: "Get work",
      description:
        "One work (book, script, campaign) with synopsis, status, format, and ordered chapters, with word counts per chapter and for the whole work. Use list_scenes with a chapter id to read the scenes.",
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
        "Ordered scenes of a chapter with their outline (description, POV/characters, locations and plotlines with the main one first, timeline event), draft status, and word count. The prose itself is left out to keep this small; read it with get_scene_manuscript.",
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
        "The prose of one scene (Markdown), a page at a time. A page ends at a paragraph or word break near maxCharacters; while the result has a nextOffset, call again with offset=nextOffset for the rest (the last page has none). Also returns the previous and next scene ids in the work's reading order, so a whole work can be read scene by scene, contentHash, to send with a change as baseContentHash, and castSuggestions: characters and items the scene's text links to with [[...]] that are not in its cast yet, which update_scene can add with addCharacterSlugs.",
      access: "read",
      input: z.object({
        sceneId: idArg("scene (from list_scenes)"),
        ...manuscriptPageArgs,
      }),
    },
    async ({ sceneId, ...pageArgs }) => {
      const scene = await storyboard.findSceneById(ctx.projectId, sceneId);
      const page = manuscriptPage(scene.content, pageArgs);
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
        contentHash: scene.contentHash,
        totalCharacters: page.total,
        offset: page.offset,
        text: page.text,
        nextOffset: page.nextOffset,
        castSuggestions: scene.castSuggestions,
        previousSceneId: scene.previousScene?.id ?? null,
        nextSceneId: scene.nextScene?.id ?? null,
      };
    },
  );

  // ── Write ──

  reg.operation(
    "create_plotline",
    {
      description:
        "Create a plotline (story arc). Nest it under another with parentPlotlineSlug for subplots. Pass builtInStructure or structureId, not both, to start it with one plot point for each beat of a structure (see list_plot_structures); then set each point's title and description to what happens in this story and keep its label, the beat's name.",
      references: "Plotline",
      input: z.object({
        name: z.string().min(1).max(200),
        description: z.string().optional(),
        thematicStatement: z
          .string()
          .optional()
          .describe("What the arc is really about"),
        parentPlotlineSlug: z.string().optional(),
        builtInStructure: z
          .enum(BUILT_IN_PLOT_STRUCTURE_KEYS)
          .optional()
          .describe("A built-in structure to start from"),
        structureId: idArg("plot structure (from list_plot_structures)")
          .optional()
          .describe("One of this world's own structures to start from"),
      }),
    },
    async (input) => {
      const { plotline } = await storyboard.createPlotline(
        ctx.projectId,
        input as CreatePlotlineDto,
        auditContextFromMcp(ctx),
      );
      return plotline;
    },
  );

  reg.operation(
    "update_plotline",
    {
      description:
        "Partially update a plotline's name, description, or thematic statement. Only the fields you pass change; renaming changes the plotline's slug (the response has the current one).",
      references: "Plotline",
      input: z.object({
        plotlineSlug: slugArg("plotline"),
        name: z.string().min(1).max(100).optional(),
        description: z.string().optional(),
        thematicStatement: z
          .string()
          .optional()
          .describe("What the arc is really about"),
        shownTexts: shownTextsArg("get_plotline", [
          "description",
          "thematicStatement",
        ]),
      }),
    },
    async ({ plotlineSlug, shownTexts, ...dto }) => {
      const { plotline } = await storyboard.updatePlotline(
        ctx.projectId,
        plotlineSlug,
        { ...dto, ...expectedTexts(shownTexts) } as UpdatePlotlineDto,
        auditContextFromMcp(ctx),
      );
      return plotline;
    },
  );

  reg.operation(
    "delete_plotline",
    {
      description:
        "Delete a plotline together with all of its plot points. Its subplots are kept and become top-level plotlines, and scenes assigned to it are kept but no longer belong to a plotline. The delete is recorded in the world's history, and undo_change restores the plotline, its plot points, and those links. Confirm with the user before deleting.",
      input: z.object({ plotlineSlug: slugArg("plotline") }),
    },
    async ({ plotlineSlug }) => {
      await storyboard.deletePlotline(
        ctx.projectId,
        plotlineSlug,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted plotline "${plotlineSlug}".`);
    },
  );

  reg.operation(
    "create_plot_point",
    {
      description:
        "Add a beat to a plotline at a sequence position. Plot points are numbered from 1; leave sequenceNumber out to add the beat at the end. Optionally link a scene, timeline event, or focal entity.",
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
          .max(PLOT_STRUCTURE_LIMITS.beatName)
          .optional()
          .describe("Structural label, e.g. 'inciting incident', 'midpoint'"),
        guidance: guidanceArg,
        targetPosition: targetPositionArg,
        sceneId: z.string().optional(),
        timelineEventId: z.string().optional(),
        entitySlugs: z
          .array(z.string())
          .max(50)
          .optional()
          .describe("Entity slugs involved in this beat"),
      }),
    },
    async ({ plotlineSlug, ...dto }) => {
      const { plotPoint } = await storyboard.createPlotPoint(
        ctx.projectId,
        plotlineSlug,
        dto as CreatePlotPointDto,
        auditContextFromMcp(ctx),
      );
      return plotPoint;
    },
  );

  reg.operation(
    "update_plot_point",
    {
      description:
        "Partially update a plot point. Plot points are numbered from 1; sequenceNumber changes only this point's number, so use reorder_plot_points to put a whole plotline in a new order. Pass null for sceneId/timelineEventId to unlink.",
      references: "PlotPoint",
      input: z.object({
        plotPointId: idArg("plot point"),
        title: z.string().min(1).max(200).optional(),
        description: z.string().optional(),
        label: z.string().max(PLOT_STRUCTURE_LIMITS.beatName).optional(),
        guidance: guidanceArg,
        targetPosition: targetPositionArg,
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
    async ({ plotPointId, ...dto }) => {
      const { plotPoint } = await storyboard.updatePlotPoint(
        ctx.projectId,
        plotPointId,
        dto as UpdatePlotPointDto,
        auditContextFromMcp(ctx),
      );
      return plotPoint;
    },
  );

  reg.operation(
    "delete_plot_point",
    {
      description:
        "Delete one plot point from its plotline. The scene, timeline event, and entities it linked to are kept, and the other plot points keep their sequence numbers. The delete is recorded in the world's history, and undo_change restores the plot point with its links. Confirm with the user before deleting.",
      input: z.object({ plotPointId: idArg("plot point (from get_plotline)") }),
    },
    async ({ plotPointId }) => {
      await storyboard.deletePlotPoint(
        ctx.projectId,
        plotPointId,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted plot point ${plotPointId}.`);
    },
  );

  reg.operation(
    "save_plot_structure",
    {
      description:
        "Save a plotline's plot points, in order, as one of this world's own structures. Each beat takes the point's label, or its title when it has none, with its guidance and targetPosition; descriptions and links stay behind. Names are unique in the world.",
      input: z.object({
        name: z.string().trim().min(1).max(PLOT_STRUCTURE_LIMITS.name),
        description: structureDescriptionArg,
        plotlineSlug: slugArg("plotline"),
      }),
    },
    async (input) => {
      const { structure } = await structures.create(
        ctx.projectId,
        input,
        auditContextFromMcp(ctx),
      );
      return structure;
    },
  );

  reg.operation(
    "update_plot_structure",
    {
      description:
        "Partially update one of this world's own structures. beats replaces every beat, so send them all, in order. Plotlines already made from the structure don't change.",
      input: z.object({
        structureId: idArg("plot structure (from list_plot_structures)"),
        name: z
          .string()
          .trim()
          .min(1)
          .max(PLOT_STRUCTURE_LIMITS.name)
          .optional(),
        description: structureDescriptionArg,
        beats: z
          .array(
            z.object({
              name: z
                .string()
                .trim()
                .min(1)
                .max(PLOT_STRUCTURE_LIMITS.beatName),
              guidance: guidanceArg,
              targetPosition: targetPositionArg,
            }),
          )
          .min(1)
          .max(PLOT_STRUCTURE_LIMITS.beats)
          .optional(),
      }),
    },
    async ({ structureId, ...dto }) => {
      const { structure } = await structures.update(
        ctx.projectId,
        structureId,
        dto,
        auditContextFromMcp(ctx),
      );
      return structure;
    },
  );

  reg.operation(
    "delete_plot_structure",
    {
      description:
        "Delete one of this world's own structures. Plotlines already made from it don't change. Confirm with the user before deleting.",
      input: z.object({
        structureId: idArg("plot structure (from list_plot_structures)"),
      }),
    },
    async ({ structureId }) => {
      await structures.delete(
        ctx.projectId,
        structureId,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted plot structure ${structureId}.`);
    },
  );

  reg.operation(
    "create_work",
    {
      description:
        "Create a work: a book, screenplay, campaign, or other container for chapters and scenes. Pass format when it is not a novel, the default.",
      references: "Work",
      input: z.object({
        title: z.string().min(1).max(200),
        synopsis: z.string().optional(),
        status: z.enum(WORK_STATUS).optional(),
        format: workFormatArg,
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

  reg.operation(
    "update_work",
    {
      description:
        "Partially update a work's title, synopsis, status, format, or manuscript publishing. Only the fields you pass change; renaming changes the work's slug (the response has the current one). publishManuscript true shows the prose of the work's scenes on the world's public wiki, so confirm with the user before turning it on.",
      references: "Work",
      input: z.object({
        workSlug: slugArg("work"),
        title: z.string().min(1).max(200).optional(),
        synopsis: z.string().optional(),
        shownTexts: shownTextsArg("get_work", ["synopsis"]),
        status: z.enum(WORK_STATUS).optional(),
        format: workFormatArg,
        publishManuscript: z
          .boolean()
          .optional()
          .describe("Show the scenes' manuscript text on the public wiki"),
      }),
    },
    async ({ workSlug, shownTexts, ...dto }) =>
      storyboard.updateWork(
        ctx.projectId,
        workSlug,
        { ...dto, ...expectedTexts(shownTexts) } as UpdateWorkDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "delete_work",
    {
      description:
        "Delete a work together with all of its chapters and scenes, including the scenes' manuscript text. Plot points linked to those scenes are kept but unlinked from them. The delete is recorded in the world's history, and undo_change restores the work, its chapters and scenes, and those links. Confirm with the user before deleting.",
      input: z.object({ workSlug: slugArg("work") }),
    },
    async ({ workSlug }) => {
      await storyboard.deleteWork(
        ctx.projectId,
        workSlug,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted work "${workSlug}".`);
    },
  );

  reg.operation(
    "create_chapter",
    {
      description:
        "Add a chapter to a work. Chapters are numbered from 1; leave sequenceNumber out to add the chapter at the end, which is usually what you want.",
      references: "Chapter",
      input: z.object({
        workSlug: slugArg("work"),
        title: z.string().min(1).max(200),
        sequenceNumber: z.number().int().min(1).optional(),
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

  reg.operation(
    "update_chapter",
    {
      description:
        "Partially update a chapter's title, notes, or sequenceNumber. Chapters are numbered from 1. sequenceNumber changes only this chapter's position number; the other chapters keep theirs, so use reorder_chapters to put a whole work in a new order. Pass null for notes to clear them.",
      references: "Chapter",
      input: z.object({
        chapterId: idArg("chapter (from get_work)"),
        title: z.string().min(1).max(200).optional(),
        sequenceNumber: z.number().int().min(1).optional(),
        notes: z.string().nullable().optional(),
      }),
    },
    async ({ chapterId, ...dto }) =>
      storyboard.updateChapter(
        ctx.projectId,
        chapterId,
        dto as UpdateChapterDto,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "delete_chapter",
    {
      description:
        "Delete a chapter together with all of its scenes, including their manuscript text. Plot points linked to those scenes are kept but unlinked from them, and the other chapters keep their sequence numbers. The delete is recorded in the world's history, and undo_change restores the chapter, its scenes, and those links. Confirm with the user before deleting.",
      input: z.object({ chapterId: idArg("chapter (from get_work)") }),
    },
    async ({ chapterId }) => {
      await storyboard.deleteChapter(
        ctx.projectId,
        chapterId,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted chapter ${chapterId}.`);
    },
  );

  reg.operation(
    "create_scene",
    {
      description:
        "Add a scene to a chapter with optional narrative content, POV character, location, plotline, and timeline event. Scenes are numbered from 1; leave sequenceNumber out to add the scene at the end of the chapter, which is usually what you want.",
      references: "Scene",
      input: z.object({
        chapterId: idArg("chapter (from get_work)"),
        title: z.string().max(200).optional(),
        sequenceNumber: z.number().int().min(1).optional(),
        description: z
          .string()
          .optional()
          .describe("Short summary of what happens"),
        content: z
          .string()
          .max(PROSE_MAX)
          .optional()
          .describe(
            "The scene's prose (Markdown). Add longer prose afterwards with write_manuscripts in append mode.",
          ),
        draftStatus: draftStatusArg.optional(),
        plotlineSlug: z.string().optional(),
        povCharacterSlug: z
          .string()
          .optional()
          .describe("Slug of the point-of-view character"),
        characterSlugs: castSlugs,
        locationSlug: z.string().optional(),
        ...sceneLists,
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

  reg.operation(
    "update_scene",
    {
      description:
        "Partially update a scene's outline and draft status. Scenes are numbered from 1. Passing content replaces the whole prose; prefer write_manuscripts for prose. Pass null to unlink plotline/POV/location/event.",
      references: "Scene",
      input: z.object({
        sceneId: idArg("scene"),
        title: z.string().max(200).nullable().optional(),
        sequenceNumber: z.number().int().min(1).optional(),
        description: z.string().nullable().optional(),
        content: z.string().max(PROSE_MAX).nullable().optional(),
        baseContentHash: baseContentHashArg,
        draftStatus: draftStatusArg.optional(),
        plotlineSlug: z.string().nullable().optional(),
        povCharacterSlug: z.string().nullable().optional(),
        characterSlugs: castSlugs,
        addCharacterSlugs: addCastSlugs,
        ...sceneListChanges,
        locationSlug: z.string().nullable().optional(),
        ...sceneLists,
        timelineEventId: z.string().nullable().optional(),
      }),
    },
    async ({ sceneId, ...dto }) => {
      const { scene } = await storyboard.updateScene(
        ctx.projectId,
        sceneId,
        dto as UpdateSceneDto,
        auditContextFromMcp(ctx),
      );
      return scene;
    },
  );

  reg.operation(
    "delete_scene",
    {
      description:
        "Delete a scene, including its manuscript text. Plot points linked to it are kept but unlinked from it, and the other scenes keep their sequence numbers. The delete is recorded in the world's history, and undo_change restores the scene with its text and links. Confirm with the user before deleting.",
      input: z.object({ sceneId: idArg("scene (from list_scenes)") }),
    },
    async ({ sceneId }) => {
      await storyboard.deleteScene(
        ctx.projectId,
        sceneId,
        auditContextFromMcp(ctx),
      );
      return textResult(`Deleted scene ${sceneId}.`);
    },
  );

  reg.operation(
    "write_scene_manuscript",
    {
      description: `Write the prose of one scene (Markdown). Mode "replace" swaps the whole text, so read it first with get_scene_manuscript; mode "append" adds paragraphs to the end, for drafting a long scene in several calls. A manuscript holds at most ${PROSE_MAX} characters, and an append that would pass that is refused. Each call is one undoable entry in the project history. Returns the new word count, not the text.`,
      references: "Scene",
      input: z.object({
        sceneId: idArg("scene"),
        content: z.string().min(1).max(PROSE_MAX),
        mode: z.enum(["replace", "append"]).default("replace"),
        baseContentHash: baseContentHashArg,
        draftStatus: draftStatusArg.optional(),
      }),
    },
    async ({ sceneId, ...write }) =>
      storyboard.writeManuscript(
        ctx.projectId,
        sceneId,
        write,
        auditContextFromMcp(ctx),
      ),
  );

  reg.operation(
    "reorder_chapters",
    {
      description:
        "Put a work's chapters in a new order. Send every chapter id of the work (from get_work) in the order you want; the change is one undoable entry in the project history.",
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

  reg.operation(
    "reorder_scenes",
    {
      description:
        "Set the complete scene order of one chapter. Include every scene already in the chapter; including a scene id from another chapter of the same work moves that scene here. One undoable entry in the project history.",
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

  reg.operation(
    "reorder_plot_points",
    {
      description:
        "Put a plotline's plot points in a new order. Send every plot point id of the plotline (from get_plotline) in the order you want; one undoable entry in the project history.",
      input: z.object({
        plotlineSlug: slugArg("plotline"),
        plotPointIds: z.array(z.string()).min(1).max(5000),
      }),
    },
    async ({ plotlineSlug, plotPointIds }) => {
      const { plotline } = await storyboard.reorderPlotPoints(
        ctx.projectId,
        plotlineSlug,
        plotPointIds,
        auditContextFromMcp(ctx),
      );
      return plotline;
    },
  );
}
