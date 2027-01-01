import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { FamilyTreeController } from "./family-tree.controller";
import { FamilyTreeService } from "./family-tree.service";
import { PublicFamilyTreeController } from "./public-family-tree.controller";

@Module({
  imports: [ProjectsModule, ImageStorageModule],
  controllers: [FamilyTreeController, PublicFamilyTreeController],
  providers: [FamilyTreeService],
  exports: [FamilyTreeService],
})
export class FamilyTreeModule {}
