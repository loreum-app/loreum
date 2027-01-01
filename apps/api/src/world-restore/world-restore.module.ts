import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { WorldRestoreController } from "./world-restore.controller";
import { RestoreJobs } from "./restore-jobs";
import { RestoreWorkerPresence } from "./restore-worker-presence";
import { WorldRestoreService } from "./world-restore.service";

@Module({
  imports: [BillingModule, BullModule.registerQueue({ name: "world-restore" })],
  controllers: [WorldRestoreController],
  providers: [WorldRestoreService, RestoreJobs, RestoreWorkerPresence],
  exports: [WorldRestoreService, RestoreWorkerPresence],
})
export class WorldRestoreModule {}
