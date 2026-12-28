import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { AppConfig } from "../config/app.config";
import { ImagesModule } from "../images/images.module";
import { TextDocumentsModule } from "../collab/documents/text-documents.module";
import { OAuthModule } from "../oauth/oauth.module";
import { CurrentInviteEmails } from "../members/invite-email";
import { WorldDigests } from "../notifications/world-digests";
import { WorldDigestListener } from "./listeners/world-digest.listener";
import { NotificationProcessor } from "./processors/notification.processor";
import { SearchIndexProcessor } from "./processors/search-index.processor";
import { MaintenanceProcessor } from "./processors/maintenance.processor";
import { NotificationListener } from "./listeners/notification.listener";
import { MaintenanceListener } from "./listeners/maintenance.listener";
import { QueueMetrics } from "./queue-metrics";
import { FAILED_JOB_RETENTION } from "./retry-ladder";
import { EdgeCacheListener } from "./listeners/edge-cache.listener";
import { EdgeCachePurger } from "../images/edge-cache-purger";
import { QueueWorkerGate } from "./queue-worker-gate";
import { ImportsModule } from "../imports/imports.module";
import {
  ImportProcessor,
  ImportSaveProcessor,
} from "./processors/import.processor";
import { ImportListener } from "./listeners/import.listener";
import { WorldRestoreModule } from "../world-restore/world-restore.module";
import { WorldRestoreProcessor } from "./processors/world-restore.processor";
import { WorldRestoreListener } from "./listeners/world-restore.listener";

@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => {
        const url = new URL(config.redis.url);
        return {
          // Applies to every queue and worker (see AppConfig.queuePrefix).
          prefix: config.queuePrefix,
          connection: {
            host: url.hostname,
            port: parseInt(url.port) || 6379,
          },
          defaultJobOptions: {
            attempts: 3,
            backoff: {
              type: "exponential",
              delay: 1000,
            },
            removeOnComplete: 10,
            removeOnFail: FAILED_JOB_RETENTION,
          },
        };
      },
    }),
    BullModule.registerQueue(
      { name: "notifications" },
      { name: "search-index" },
      { name: "maintenance" },
      { name: "imports" },
      { name: "import-saves" },
      { name: "world-restore" },
    ),
    // Domain modules will be imported here as they are created
    // so processors can call their service methods
    ImagesModule,
    OAuthModule,
    TextDocumentsModule,
    ImportsModule,
    WorldRestoreModule,
  ],
  providers: [
    // Processors (retry, dedupe, dispatch to domain services)
    NotificationProcessor,
    CurrentInviteEmails,
    WorldDigests,
    SearchIndexProcessor,
    MaintenanceProcessor,
    ImportProcessor,
    ImportSaveProcessor,
    WorldRestoreProcessor,
    // Listeners (event → job translation)
    NotificationListener,
    WorldDigestListener,
    MaintenanceListener,
    ImportListener,
    WorldRestoreListener,
    QueueMetrics,
    EdgeCacheListener,
    EdgeCachePurger,
    {
      provide: QueueWorkerGate,
      inject: [
        AppConfig,
        NotificationProcessor,
        SearchIndexProcessor,
        MaintenanceProcessor,
        ImportProcessor,
        ImportSaveProcessor,
        WorldRestoreProcessor,
      ],
      useFactory: (
        config: AppConfig,
        ...processors: [
          NotificationProcessor,
          SearchIndexProcessor,
          MaintenanceProcessor,
          ImportProcessor,
          ImportSaveProcessor,
          WorldRestoreProcessor,
        ]
      ) => new QueueWorkerGate(config.deploymentSlot, processors),
    },
  ],
  exports: [BullModule, QueueWorkerGate],
})
export class QueueModule {}
