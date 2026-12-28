import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { WorldRestoreController } from "./world-restore.controller";
import { RestoreWorkerPresence } from "./restore-worker-presence";
import { WorldRestoreService } from "./world-restore.service";

@Module({
  imports: [BillingModule],
  controllers: [WorldRestoreController],
  providers: [WorldRestoreService, RestoreWorkerPresence],
  exports: [WorldRestoreService, RestoreWorkerPresence],
})
export class WorldRestoreModule {}
