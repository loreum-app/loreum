import { Global, Module } from "@nestjs/common";
import { WorldAccessService } from "./world-access.service";
import { WorldAccessGuard } from "./world-access.guard";

// Global: almost every module has world routes that use WorldAccessGuard.
@Global()
@Module({
  providers: [WorldAccessService, WorldAccessGuard],
  exports: [WorldAccessService, WorldAccessGuard],
})
export class WorldAccessModule {}
