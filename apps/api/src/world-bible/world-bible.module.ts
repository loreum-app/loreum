import { Module } from "@nestjs/common";
import { EntitiesModule } from "../entities/entities.module";
import { ImageStorageModule } from "../images/image-storage.module";
import { ReferencesModule } from "../references/references.module";
import { BibleRecords } from "./bible-records";
import { WorldBibleController } from "./world-bible.controller";
import { WorldBibleService } from "./world-bible.service";

@Module({
  imports: [EntitiesModule, ImageStorageModule, ReferencesModule],
  controllers: [WorldBibleController],
  providers: [WorldBibleService, BibleRecords],
})
export class WorldBibleModule {}
