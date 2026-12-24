import { Global, Module } from "@nestjs/common";
import { DiscoveryModule } from "@nestjs/core";
import { WorldAccessService } from "./world-access.service";
import { WorldAccessGuard } from "./world-access.guard";
import { WorldRouteCheck } from "./world-route-check";
import { VisibilityVersions } from "./visibility-versions";
import { WorldVisits } from "./world-visits";
import { PlayerRenames } from "./player-renames";

// Global: almost every module has world routes that use WorldAccessGuard.
@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [
    WorldAccessService,
    WorldAccessGuard,
    WorldRouteCheck,
    VisibilityVersions,
    PlayerRenames,
    WorldVisits,
  ],
  exports: [
    WorldAccessService,
    WorldAccessGuard,
    VisibilityVersions,
    PlayerRenames,
    WorldVisits,
  ],
})
export class WorldAccessModule {}
