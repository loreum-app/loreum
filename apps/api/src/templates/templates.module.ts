import { Module } from "@nestjs/common";
import { EntityFieldSchemasModule } from "../entity-field-schemas/entity-field-schemas.module";
import { EntityTypesModule } from "../entity-types/entity-types.module";
import { ProjectsModule } from "../projects/projects.module";
import { TagsModule } from "../tags/tags.module";
import { TemplatesController } from "./templates.controller";
import { TemplatesService } from "./templates.service";

@Module({
  imports: [
    ProjectsModule,
    EntityTypesModule,
    EntityFieldSchemasModule,
    TagsModule,
  ],
  controllers: [TemplatesController],
  providers: [TemplatesService],
})
export class TemplatesModule {}
