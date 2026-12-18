import { Global, Module } from "@nestjs/common";
import { DiscoveryModule } from "@nestjs/core";
import { WorldAccessService } from "./world-access.service";
import { WorldAccessGuard } from "./world-access.guard";
import { WorldRouteCheck } from "./world-route-check";
import { VisibilityVersions } from "./visibility-versions";

// Global: almost every module has world routes that use WorldAccessGuard.
@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [
    WorldAccessService,
    WorldAccessGuard,
    WorldRouteCheck,
    VisibilityVersions,
  ],
  exports: [WorldAccessService, WorldAccessGuard, VisibilityVersions],
})
export class WorldAccessModule {}
