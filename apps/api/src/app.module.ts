import { Module } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { AppConfigModule } from "./config/config.module";
import { MembersModule } from "./members/members.module";
import { VisibilityInterceptor } from "./world-access/visibility.interceptor";
import { CommentsModule } from "./comments/comments.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { NotesModule } from "./notes/notes.module";
import { PrismaModule } from "./prisma/prisma.module";
import { AuthModule } from "./auth/auth.module";
import { ApiKeysModule } from "./api-keys/api-keys.module";
import { WorldAccessModule } from "./world-access/world-access.module";
import { OAuthModule } from "./oauth/oauth.module";
import { BillingModule } from "./billing/billing.module";
import { SearchModule } from "./search/search.module";
import { AppThrottlerGuard } from "./common/guards/app-throttler.guard";
import { SharedRedisModule } from "./redis/shared-redis";
import { ThrottleModule } from "./throttle/throttle.module";
import { ObservabilityModule } from "./observability/observability.module";
import { QueueModule } from "./queue/queue.module";
import { ReadinessModule } from "./observability/readiness.module";
import { MailModule } from "./mail/mail.module";
import { ProjectsModule } from "./projects/projects.module";
import { ProfilesModule } from "./profiles/profiles.module";
import { EntityTypesModule } from "./entity-types/entity-types.module";
import { EntitiesModule } from "./entities/entities.module";
import { EntityFieldSchemasModule } from "./entity-field-schemas/entity-field-schemas.module";
import { BuiltInTypesModule } from "./built-in-types/built-in-types.module";
import { TagsModule } from "./tags/tags.module";
import { TemplatesModule } from "./templates/templates.module";
import { RelationshipsModule } from "./relationships/relationships.module";
import { TimelineModule } from "./timeline/timeline.module";
import { LoreModule } from "./lore/lore.module";
import { StoryboardModule } from "./storyboard/storyboard.module";
import { StyleGuideModule } from "./style-guide/style-guide.module";
import { McpModule } from "./mcp/mcp.module";
import { AuditModule } from "./audit/audit.module";
import { ReferencesModule } from "./references/references.module";
import { ImagesModule } from "./images/images.module";
import { FamilyTreeModule } from "./family-tree/family-tree.module";
import { GalaxyModule } from "./galaxy/galaxy.module";
import { MapsModule } from "./maps/maps.module";
import { QuestsModule } from "./quests/quests.module";
import { ScriptSheetsModule } from "./script-sheets/script-sheets.module";
import { StoryFactsModule } from "./story-facts/story-facts.module";
import { WorldBibleModule } from "./world-bible/world-bible.module";
import { ConsistencyModule } from "./consistency/consistency.module";
import { KnowledgeModule } from "./knowledge/knowledge.module";
import { WikiRevalidationModule } from "./wiki-revalidation/wiki-revalidation.module";
import { AccessChangesModule } from "./collab/access-changes";
import { CollabModule } from "./collab/collab.module";
import { ImportsModule } from "./imports/imports.module";
import { WorldRestoreModule } from "./world-restore/world-restore.module";
import { AppController } from "./app.controller";
import { EmailVerifiedInterceptor } from "./auth/guards/email-verified.interceptor";

@Module({
  imports: [
    // Core infrastructure
    AppConfigModule,
    PrismaModule,
    WikiRevalidationModule,
    EventEmitterModule.forRoot(),
    SharedRedisModule,
    ThrottleModule,
    MailModule,
    ObservabilityModule,
    AccessChangesModule,

    // Auth + plans
    AuthModule,
    ApiKeysModule,
    WorldAccessModule,
    BillingModule,
    OAuthModule,

    // Queue (centralized — imports domain modules for processor dispatch)
    QueueModule,
    ReadinessModule,

    // Domain modules
    ProjectsModule,
    ProfilesModule,
    EntityTypesModule,
    EntitiesModule,
    EntityFieldSchemasModule,
    BuiltInTypesModule,
    TagsModule,
    TemplatesModule,
    RelationshipsModule,
    TimelineModule,
    LoreModule,
    ReferencesModule,
    ImagesModule,
    StoryboardModule,
    StyleGuideModule,
    SearchModule,
    McpModule,
    AuditModule,
    FamilyTreeModule,
    GalaxyModule,
    MapsModule,
    QuestsModule,
    StoryFactsModule,
    WorldBibleModule,
    ConsistencyModule,
    ScriptSheetsModule,
    KnowledgeModule,
    MembersModule,
    CommentsModule,
    NotesModule,
    NotificationsModule,
    CollabModule,
    ImportsModule,
    WorldRestoreModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: EmailVerifiedInterceptor },
    { provide: APP_INTERCEPTOR, useClass: VisibilityInterceptor },
  ],
})
export class AppModule {}
