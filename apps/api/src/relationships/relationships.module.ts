import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { EntitiesModule } from "../entities/entities.module";
import { MembershipsController } from "./memberships.controller";
import { RelationshipsController } from "./relationships.controller";
import { RelationshipsService } from "./relationships.service";
import { TreeLayoutsService } from "./tree-layouts.service";

@Module({
  imports: [ProjectsModule, EntitiesModule],
  controllers: [RelationshipsController, MembershipsController],
  providers: [RelationshipsService, TreeLayoutsService],
  exports: [RelationshipsService, TreeLayoutsService],
})
export class RelationshipsModule {}
