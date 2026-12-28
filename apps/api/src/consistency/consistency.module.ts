import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ReferencesModule } from "../references/references.module";
import { ConsistencyController } from "./consistency.controller";
import { DismissalsService } from "./dismissals.service";
import { WorldCheckService } from "./world-check.service";

@Module({
  imports: [ProjectsModule, ReferencesModule],
  controllers: [ConsistencyController],
  providers: [WorldCheckService, DismissalsService],
})
export class ConsistencyModule {}
