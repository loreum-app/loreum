import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { CommentsModule } from "../comments/comments.module";
import { NotesModule } from "../notes/notes.module";
import { ProjectsModule } from "../projects/projects.module";
import { EntitiesModule } from "../entities/entities.module";
import { EntityFieldSchemasModule } from "../entity-field-schemas/entity-field-schemas.module";
import { BuiltInTypesModule } from "../built-in-types/built-in-types.module";
import { EntityTypesModule } from "../entity-types/entity-types.module";
import { StoryboardModule } from "../storyboard/storyboard.module";
import { RelationshipsModule } from "../relationships/relationships.module";
import { LoreModule } from "../lore/lore.module";
import { TemplatesModule } from "../templates/templates.module";
import { TimelineModule } from "../timeline/timeline.module";
import { TagsModule } from "../tags/tags.module";
import { SearchModule } from "../search/search.module";
import { StyleGuideModule } from "../style-guide/style-guide.module";
import { OAuthModule } from "../oauth/oauth.module";
import { ReferencesModule } from "../references/references.module";
import { ImagesModule } from "../images/images.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { MapsModule } from "../maps/maps.module";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { QuestsModule } from "../quests/quests.module";
import { StoryFactsModule } from "../story-facts/story-facts.module";
import {
  NodeRemoteImageTransport,
  REMOTE_IMAGE_TRANSPORT,
  RemoteImageFetcher,
} from "../images/remote-image";
import { McpController } from "./mcp.controller";
import { McpService } from "./mcp.service";
import { McpAuthGuard, McpCredentials } from "./mcp-auth.guard";
import { McpSearchLimit } from "./mcp-search-limit";
import { McpAccessLogMiddleware } from "./mcp-access-log.middleware";

@Module({
  imports: [
    ProjectsModule,
    EntitiesModule,
    EntityFieldSchemasModule,
    BuiltInTypesModule,
    EntityTypesModule,
    TemplatesModule,
    StoryboardModule,
    RelationshipsModule,
    LoreModule,
    TimelineModule,
    TagsModule,
    SearchModule,
    StyleGuideModule,
    OAuthModule,
    ReferencesModule,
    ImagesModule,
    ImageStorageModule,
    MapsModule,
    QuestsModule,
    StoryFactsModule,
    KnowledgeModule,
    CommentsModule,
    NotesModule,
  ],
  controllers: [McpController],
  providers: [
    McpService,
    McpSearchLimit,
    McpAuthGuard,
    McpCredentials,
    RemoteImageFetcher,
    { provide: REMOTE_IMAGE_TRANSPORT, useClass: NodeRemoteImageTransport },
  ],
})
export class McpModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Nest matches route strings by prefix, so "mcp" covers /mcp and /mcp/:slug.
    consumer.apply(McpAccessLogMiddleware).forRoutes("mcp");
  }
}
