import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { EntitiesModule } from "../entities/entities.module";
import { MembershipsController } from "./memberships.controller";
import { RelationshipsController } from "./relationships.controller";
import { RelationshipsService } from "./relationships.service";

@Module({
  imports: [ProjectsModule, EntitiesModule],
  controllers: [RelationshipsController, MembershipsController],
  providers: [RelationshipsService],
  exports: [RelationshipsService],
})
export class RelationshipsModule {}
