import { Module } from "@nestjs/common";
import { EntitiesModule } from "../entities/entities.module";
import { EntityFieldSchemasModule } from "../entity-field-schemas/entity-field-schemas.module";
import { EntityTypesModule } from "../entity-types/entity-types.module";
import { ProjectsModule } from "../projects/projects.module";
import { TagsModule } from "../tags/tags.module";
import { ReadyMadeController } from "./ready-made.controller";
import { ReadyMadeService } from "./ready-made.service";
import { TemplatesController } from "./templates.controller";
import { TemplatesService } from "./templates.service";

@Module({
  imports: [
    ProjectsModule,
    EntityTypesModule,
    EntityFieldSchemasModule,
    TagsModule,
    EntitiesModule,
  ],
  controllers: [TemplatesController, ReadyMadeController],
  providers: [TemplatesService, ReadyMadeService],
  exports: [ReadyMadeService],
})
export class TemplatesModule {}
