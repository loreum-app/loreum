import { Module } from "@nestjs/common";
import { ImageStorageModule } from "../images/image-storage.module";
import {
  MyProfileController,
  PublicProfilesController,
} from "./profiles.controller";
import { ProfilesService } from "./profiles.service";

@Module({
  imports: [ImageStorageModule],
  controllers: [MyProfileController, PublicProfilesController],
  providers: [ProfilesService],
})
export class ProfilesModule {}
