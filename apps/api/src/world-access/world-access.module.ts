import { Global, Module } from "@nestjs/common";
import { DiscoveryModule } from "@nestjs/core";
import { WorldAccessService } from "./world-access.service";
import { WorldAccessGuard } from "./world-access.guard";
import { WorldRouteCheck } from "./world-route-check";

// Global: almost every module has world routes that use WorldAccessGuard.
@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [WorldAccessService, WorldAccessGuard, WorldRouteCheck],
  exports: [WorldAccessService, WorldAccessGuard],
})
export class WorldAccessModule {}
