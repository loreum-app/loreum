import { Module } from "@nestjs/common";
import {
  MyProfileController,
  PublicProfilesController,
} from "./profiles.controller";
import { ProfilesService } from "./profiles.service";

@Module({
  controllers: [MyProfileController, PublicProfilesController],
  providers: [ProfilesService],
})
export class ProfilesModule {}
