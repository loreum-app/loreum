import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ReferencesService } from "../references/references.service";
import { Request, Response } from "express";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import type { McpHttpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import type { NodeMcpRequestHandler } from "@modelcontextprotocol/node";
import { ProjectsService } from "../projects/projects.service";
import { EntitiesService } from "../entities/entities.service";
import { EntityFieldSchemasService } from "../entity-field-schemas/entity-field-schemas.service";
import { EntityTypesService } from "../entity-types/entity-types.service";
import { ReadyMadeService } from "../templates/ready-made.service";
import { BuiltInTypesService } from "../built-in-types/built-in-types.service";
import { StoryboardService } from "../storyboard/storyboard.service";
import { ReaderStoryService } from "../storyboard/reader-story.service";
import { PlotStructuresService } from "../storyboard/plot-structures.service";
import { RelationshipsService } from "../relationships/relationships.service";
import { TreeLayoutsService } from "../relationships/tree-layouts.service";
import { LoreService } from "../lore/lore.service";
import { LoreCategoriesService } from "../lore/lore-categories.service";
import { TimelineService } from "../timeline/timeline.service";
import { ErasService } from "../timeline/eras.service";
import { TagsService } from "../tags/tags.service";
import { SearchService } from "../search/search.service";
import { StyleGuideService } from "../style-guide/style-guide.service";
import { ImagesService } from "../images/images.service";
import { GalleryService } from "../images/gallery.service";
import { RemoteImageFetcher } from "../images/remote-image";
import { AppConfig } from "../config/app.config";
import { PlayerRenames } from "../world-access/player-renames";
import { PrismaService } from "../prisma/prisma.service";
import { McpAuthContext } from "../oauth/oauth.types";
import { mcpContextFromAuthInfo } from "./mcp-auth.guard";
import { McpSearchLimit } from "./mcp-search-limit";
import { mcpViewer, ToolRegistrar } from "./tool-utils";
import {
  assertOwnCharacter,
  playerEntityUpdate,
} from "../world-access/player-edits";
import {
  registerProjectTools,
  registerProjectWriteTools,
} from "./tools/project.tools";
import { registerEntityTools } from "./tools/entity.tools";
import { registerImageTools } from "./tools/image.tools";
import { registerRelationshipTools } from "./tools/relationship.tools";
import { registerLoreTools } from "./tools/lore.tools";
import { registerTimelineTools } from "./tools/timeline.tools";
import { registerStoryboardTools } from "./tools/storyboard.tools";
import { registerReaderStoryTools } from "./tools/reader-story.tools";
import { registerStyleGuideTools } from "./tools/style-guide.tools";
import { registerChatGptTools } from "./tools/chatgpt.tools";
import { registerHistoryTools } from "./tools/history.tools";
import { registerWriteTools } from "./tools/write.tools";
import { registerMapTools } from "./tools/map.tools";
import { registerQuestTools } from "./tools/quest.tools";
import { registerKnowledgeTools } from "./tools/knowledge.tools";
import { KnowledgeService } from "../knowledge/knowledge.service";
import { registerCommentTools } from "./tools/comment.tools";
import { CommentsService } from "../comments/comments.service";
import { NotesService } from "../notes/notes.service";
import { MapsService } from "../maps/maps.service";
import { MapViewService } from "../maps/map-view.service";
import { MapLayersService } from "../maps/map-layers.service";
import { ConversationsService } from "../quests/conversations.service";
import { QuestsService } from "../quests/quests.service";
import { StoryCheckService } from "../story-facts/story-check.service";
import { CallLimits } from "../throttle/call-limits";
import { StoryFactsService } from "../story-facts/story-facts.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { WorldAccessService } from "../world-access/world-access.service";
import type { Visibility } from "../world-access/visibility";
import type { WorldViewer } from "../world-access/world-viewer";

export const MCP_SERVER_NAME = "loreum";
export const MCP_SERVER_VERSION = "0.2.0";

/**
 * Builds the per-request MCP server for the project the caller's credential is
 * bound to. The handler is stateless (no sessions), so it works unchanged
 * behind load balancers and PM2 clusters, and serves both the 2026-07-28
 * protocol and 2025-era clients (claude.ai, Claude Code, Cursor…) through the
 * SDK's legacy fallback.
 *
 * Tools call the domain services directly with `ctx.projectId` closed over from
 * the credential — the project is never taken from tool input.
 */
@Injectable()
export class McpService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(McpService.name);
  private handler!: McpHttpHandler;
  private nodeHandler!: NodeMcpRequestHandler;

  constructor(
    private projectsService: ProjectsService,
    private entitiesService: EntitiesService,
    private entityFieldSchemasService: EntityFieldSchemasService,
    private entityTypesService: EntityTypesService,
    private readyMadeService: ReadyMadeService,
    private builtInTypesService: BuiltInTypesService,
    private storyboardService: StoryboardService,
    private plotStructuresService: PlotStructuresService,
    private readerStoryService: ReaderStoryService,
    private relationshipsService: RelationshipsService,
    private treeLayouts: TreeLayoutsService,
    private loreService: LoreService,
    private loreCategoriesService: LoreCategoriesService,
    private timelineService: TimelineService,
    private erasService: ErasService,
    private tagsService: TagsService,
    private searchService: SearchService,
    private searchLimit: McpSearchLimit,
    private styleGuideService: StyleGuideService,
    private referencesService: ReferencesService,
    private imagesService: ImagesService,
    private galleryService: GalleryService,
    private mapsService: MapsService,
    private mapViewService: MapViewService,
    private mapLayersService: MapLayersService,
    private questsService: QuestsService,
    private conversationsService: ConversationsService,
    private storyFactsService: StoryFactsService,
    private storyCheckService: StoryCheckService,
    private callLimits: CallLimits,
    private remoteImageFetcher: RemoteImageFetcher,
    private auditLedger: AuditLedgerService,
    private config: AppConfig,
    private worldAccess: WorldAccessService,
    private prisma: PrismaService,
    private commentsService: CommentsService,
    private notesService: NotesService,
    private playerRenames: PlayerRenames,
    private knowledgeService: KnowledgeService,
  ) {}

  onModuleInit() {
    this.handler = createMcpHandler(
      ({ authInfo }) => {
        const ctx = mcpContextFromAuthInfo(authInfo);
        if (!ctx) {
          // The guard always runs first; reaching here is a wiring bug.
          throw new Error(
            "MCP request reached the handler without an auth context",
          );
        }
        return this.createServer(ctx);
      },
      {
        onerror: (err) => this.logger.warn(`MCP handler: ${err.message}`),
      },
    );
    this.nodeHandler = toNodeHandler(this.handler, {
      onerror: (err) =>
        this.logger.error(`MCP transport: ${err.message}`, err.stack),
    });
  }

  async onModuleDestroy() {
    await this.handler?.close();
  }

  /**
   * The visibility of the player a connection acts as. Read at the time of
   * the call, so a change of assignments applies at once.
   */
  private async playerVisibility(ctx: McpAuthContext): Promise<Visibility> {
    const grant = await this.worldAccess.accessOf(
      { id: ctx.projectId, ownerId: await this.ownerOf(ctx.projectId) },
      ctx.userId,
    );
    if (!grant) throw new NotFoundException("Project not found");
    return this.worldAccess.visibilityFor(ctx.projectId, grant);
  }

  private async ownerOf(projectId: string): Promise<string> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { ownerId: true },
    });
    return project.ownerId;
  }

  /** Serve one HTTP exchange. The body was already parsed by Nest. */
  handle(req: Request, res: Response, parsedBody: unknown): Promise<void> {
    return this.nodeHandler(req, res, parsedBody);
  }

  /** A fresh server exposing exactly the tools this credential may use. */
  createServer(ctx: McpAuthContext): McpServer {
    const server = new McpServer(
      { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION, title: "Loreum" },
      {
        instructions: [
          ctx.role === "PLAYER"
            ? `You are connected as a player in the Loreum world "${ctx.projectSlug}". You see what the GM hasn't marked secret, and the characters assigned to the player${
                ctx.permissions === "READ_WRITE"
                  ? "; you can change those characters' text, other names, custom fields, and gallery, and write comments and notes when the GM allows it, and nothing else"
                  : ", read-only"
              }.`
            : `You are connected to the Loreum world "${ctx.projectSlug}" with ${
                ctx.permissions === "READ_WRITE"
                  ? "read and write"
                  : "read-only"
              } access.`,
          "Start with get_project for an overview, then search_project or the list_* tools to find things by slug/id before reading or editing them.",
          "Entities (characters, locations, organizations, items) are addressed by slug; timeline events, scenes, chapters, plot points, and relationships by id.",
          "Timeline date fields differ by calendar mode; get_project → timeline.dateGuide says exactly which fields to fill and in what format.",
          ctx.permissions === "READ_WRITE" && ctx.role === "PLAYER"
            ? "Change a character with the entities tool's update list, and its pictures with the gallery tool. list_history shows the changes you made, and undo_change reverses one. Comment on records with add_comment, and write notes with write_note."
            : ctx.permissions === "READ_WRITE"
              ? `There is one write tool per kind of record (entities, relationships, timeline, lore, story, tags, entity_types, gallery, maps, ${this.config.quests.enabled ? "story_facts, conversations, quests, " : ""}knowledge, world), each taking lists of changes, and one delete tool for every kind. Make related changes of one kind in one call: it is saved all or nothing as one entry in the world's history. Before creating something, search for it to avoid duplicates. list_history shows the history, and undo_change reverses an entry, including a delete. Still confirm with the user before deleting.`
              : "This connection cannot modify the world; ask the user for a read-write connection if changes are needed.",
        ].join(" "),
      },
    );

    // A player's change is checked with what they see after the changes before
    // it in the same call, which a viewer of its own wouldn't know.
    const playerWriter = async (): Promise<WorldViewer> => ({
      ...(await mcpViewer(this.worldAccess, ctx, "write")),
      visibility: () => reg.visibility(),
    });
    const reg: ToolRegistrar = new ToolRegistrar(
      server,
      ctx,
      this.logger,
      this.referencesService,
      () => this.playerVisibility(ctx),
      {
        entityUpdate: async (entitySlug, updates) =>
          playerEntityUpdate(
            this.prisma,
            await playerWriter(),
            entitySlug,
            updates,
          ),
        admitNames: async (entitySlug, updates, earlier) =>
          this.playerRenames.admit(
            await playerWriter(),
            entitySlug,
            updates,
            earlier,
          ),
        noteRefusedNames: async (entitySlug, updates, error) =>
          this.playerRenames.noteRefusal(
            await playerWriter(),
            entitySlug,
            updates,
            error,
          ),
        galleryEdit: async (entitySlug) => {
          await assertOwnCharacter(
            this.prisma,
            await mcpViewer(this.worldAccess, ctx, "write"),
            entitySlug,
          );
        },
      },
    );
    const isPlayer = ctx.role === "PLAYER";

    // Registration order is the tools/list order; keep it stable so clients
    // can cache the list and LLM prompt caches hit.
    registerProjectTools(reg, ctx, {
      projects: this.projectsService,
      search: this.searchService,
      searchLimit: this.searchLimit,
      entityTypes: this.entityTypesService,
      builtInTypes: this.builtInTypesService,
      tags: this.tagsService,
      questsEnabled: this.config.quests.enabled,
      worldAccess: this.worldAccess,
    });
    // ChatGPT's connector contract (`search` / `fetch`) sits right after the
    // orientation tools so every client sees the same stable order.
    registerChatGptTools(reg, ctx, {
      search: this.searchService,
      searchLimit: this.searchLimit,
      entities: this.entitiesService,
      lore: this.loreService,
      timeline: this.timelineService,
      storyboard: this.storyboardService,
      readerStory: this.readerStoryService,
      quests: this.questsService,
      conversations: this.conversationsService,
      webUrl: this.config.webUrl,
      questsEnabled: this.config.quests.enabled,
    });
    registerProjectWriteTools(reg, ctx, {
      projects: this.projectsService,
      entityTypes: this.entityTypesService,
      builtInTypes: this.builtInTypesService,
      readyMade: this.readyMadeService,
      tags: this.tagsService,
      worldAccess: this.worldAccess,
    });
    // The style guide is the authors' preparation.
    if (!isPlayer) registerStyleGuideTools(reg, ctx, this.styleGuideService);
    registerEntityTools(
      reg,
      ctx,
      this.entitiesService,
      this.entityFieldSchemasService,
      this.config.quests.enabled,
    );
    registerImageTools(reg, ctx, {
      images: this.imagesService,
      gallery: this.galleryService,
      remoteImages: this.remoteImageFetcher,
    });
    registerRelationshipTools(
      reg,
      ctx,
      this.relationshipsService,
      this.treeLayouts,
    );
    registerLoreTools(reg, ctx, this.loreService, this.loreCategoriesService);
    registerTimelineTools(reg, ctx, {
      timeline: this.timelineService,
      eras: this.erasService,
      projects: this.projectsService,
      worldAccess: this.worldAccess,
    });
    if (!isPlayer) {
      registerStoryboardTools(
        reg,
        ctx,
        this.storyboardService,
        this.plotStructuresService,
      );
    } else if (ctx.readsStoryboard) {
      registerReaderStoryTools(reg, ctx, this.readerStoryService);
    }
    registerMapTools(reg, ctx, {
      maps: this.mapsService,
      mapViews: this.mapViewService,
      layers: this.mapLayersService,
      worldAccess: this.worldAccess,
    });
    if (this.config.quests.enabled) {
      registerQuestTools(reg, ctx, {
        quests: this.questsService,
        conversations: this.conversationsService,
        storyFacts: this.storyFactsService,
        storyCheck: this.storyCheckService,
        callLimits: this.callLimits,
        prisma: this.prisma,
      });
    }
    registerKnowledgeTools(reg, ctx, {
      knowledge: this.knowledgeService,
      worldAccess: this.worldAccess,
      prisma: this.prisma,
      questsEnabled: this.config.quests.enabled,
    });
    registerHistoryTools(reg, ctx, this.auditLedger, this.worldAccess);
    // After every operation: the write tools run the operations registered
    // above.
    registerWriteTools(reg, ctx, this.auditLedger, this.logger);
    // Comments and notes come with collaboration, as their REST routes do.
    if (this.config.collaboration.enabled) {
      registerCommentTools(reg, ctx, {
        comments: this.commentsService,
        notes: this.notesService,
        worldAccess: this.worldAccess,
      });
    }

    server.registerResource(
      "project_overview",
      "loreum://project/overview",
      {
        title: "Project overview",
        description:
          "Name, description, timeline settings, and content counts of the connected world",
        mimeType: "application/json",
      },
      async (uri) => {
        const summary = await this.projectsService.getSummary(
          ctx.projectId,
          await reg.visibility(),
        );
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(summary, null, 2),
            },
          ],
        };
      },
    );

    return server;
  }
}
