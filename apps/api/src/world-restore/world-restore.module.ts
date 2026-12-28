import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { WorldRestoreController } from "./world-restore.controller";
import { WorldRestoreService } from "./world-restore.service";

@Module({
  imports: [BillingModule],
  controllers: [WorldRestoreController],
  providers: [WorldRestoreService],
  exports: [WorldRestoreService],
})
export class WorldRestoreModule {}
