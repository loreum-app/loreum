import { Module } from "@nestjs/common";
import { BillingModule } from "../billing/billing.module";
import { EntitiesModule } from "../entities/entities.module";
import { EntityFieldSchemasModule } from "../entity-field-schemas/entity-field-schemas.module";
import { EntityTypesModule } from "../entity-types/entity-types.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { ImagesModule } from "../images/images.module";
import { LoreModule } from "../lore/lore.module";
import { ProjectsModule } from "../projects/projects.module";
import { ImportFiles } from "./import-files";
import { ImportPlanner } from "./import-planner";
import { ImportSaver } from "./import-saver";
import { ImportUndoer } from "./import-undoer";
import { ImportsController } from "./imports.controller";
import { ImportsService } from "./imports.service";
import { SavedParts } from "./saved-parts";
import { WorldSnapshots } from "./world-snapshots";

@Module({
  imports: [
    BillingModule,
    ProjectsModule,
    EntitiesModule,
    LoreModule,
    EntityTypesModule,
    EntityFieldSchemasModule,
    ImagesModule,
    ImageStorageModule,
  ],
  controllers: [ImportsController],
  providers: [
    ImportsService,
    ImportSaver,
    ImportUndoer,
    ImportPlanner,
    ImportFiles,
    SavedParts,
    WorldSnapshots,
  ],
  exports: [ImportsService],
})
export class ImportsModule {}
