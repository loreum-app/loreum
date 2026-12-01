import { Module } from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { IMAGE_STORAGE, R2ImageStorage } from "./image-storage";
import { ImagesService } from "./images.service";

/**
 * Image files and their storage, without routes, so modules the image routes
 * depend on (projects) can use it too.
 */
@Module({
  providers: [
    {
      provide: IMAGE_STORAGE,
      inject: [AppConfig],
      // Reading the settings throws on a missing variable, so the API refuses
      // to start without image storage instead of failing on first upload.
      useFactory: (config: AppConfig) => new R2ImageStorage(config.r2),
    },
    ImagesService,
  ],
  exports: [ImagesService],
})
export class ImageStorageModule {}
