import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { AuditLedgerService } from "./audit/audit-ledger.service";
import { RecordChanges } from "./audit/record-changes";
import { EntitlementsService } from "./billing/entitlements.service";
import { Clock } from "./common/clock";
import { AppConfig } from "./config/app.config";
import { AppConfigModule } from "./config/config.module";
import { OutboundMail } from "./mail/outbound-mail";
import { WorldDigests } from "./notifications/world-digests";
import { MetricsService } from "./observability/metrics.service";
import { PrismaModule } from "./prisma/prisma.module";
import { EdgeCacheListener } from "./queue/listeners/edge-cache.listener";
import { WorldDigestListener } from "./queue/listeners/world-digest.listener";
import { WorldRestoreListener } from "./queue/listeners/world-restore.listener";
import { WorldRestoreProcessor } from "./queue/processors/world-restore.processor";
import { queueConnection } from "./queue/queue-connection";
import { QueueWorkerGate } from "./queue/queue-worker-gate";
import { SharedRedisModule } from "./redis/shared-redis";
import { WikiRevalidationModule } from "./wiki-revalidation/wiki-revalidation.module";
import { VisibilityVersions } from "./world-access/visibility-versions";
import { WorldAccessService } from "./world-access/world-access.service";
import { WorldVisits } from "./world-access/world-visits";
import { RestoreJobs } from "./world-restore/restore-jobs";
import { RestoreWorkerPresence } from "./world-restore/restore-worker-presence";
import { WorldRestoreService } from "./world-restore/world-restore.service";

/**
 * What the process that only restores worlds needs (restore-worker.ts). It
 * names services instead of the modules they are in, whose controllers need
 * everything that serves requests. The listeners are those of what a restore
 * announces; the jobs they queue run in the API.
 */
@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    WikiRevalidationModule,
    EventEmitterModule.forRoot(),
    SharedRedisModule,
    queueConnection(),
    BullModule.registerQueue(
      { name: "world-restore" },
      { name: "maintenance" },
      { name: "notifications" },
    ),
  ],
  providers: [
    Clock,
    EntitlementsService,
    WorldAccessService,
    VisibilityVersions,
    RecordChanges,
    AuditLedgerService,
    WorldRestoreService,
    RestoreJobs,
    RestoreWorkerPresence,
    WorldRestoreProcessor,
    WorldRestoreListener,
    EdgeCacheListener,
    WorldDigestListener,
    WorldDigests,
    WorldVisits,
    OutboundMail,
    // Counts what the mail service does, and is served nowhere.
    MetricsService,
    {
      provide: QueueWorkerGate,
      inject: [AppConfig, WorldRestoreProcessor],
      useFactory: (config: AppConfig, restores: WorldRestoreProcessor) =>
        new QueueWorkerGate(config.deploymentSlot, [restores]),
    },
  ],
})
export class RestoreWorkerModule {}
