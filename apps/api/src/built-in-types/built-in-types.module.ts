import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { BuiltInTypesController } from "./built-in-types.controller";
import { BuiltInTypesService } from "./built-in-types.service";

@Module({
  imports: [ProjectsModule],
  controllers: [BuiltInTypesController],
  providers: [BuiltInTypesService],
  exports: [BuiltInTypesService],
})
export class BuiltInTypesModule {}
