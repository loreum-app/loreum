import { Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { GalleryController } from "./gallery.controller";
import { GalleryService } from "./gallery.service";
import { ImageReadGuard } from "./image-read.guard";
import { ImageStorageModule } from "./image-storage.module";
import { ImageSweepService } from "./image-sweep.service";
import { ImagesController } from "./images.controller";

@Module({
  imports: [ImageStorageModule, ProjectsModule],
  controllers: [ImagesController, GalleryController],
  providers: [GalleryService, ImageSweepService, ImageReadGuard],
  exports: [ImageSweepService, GalleryService],
})
export class ImagesModule {}
