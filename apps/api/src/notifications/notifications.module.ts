import { Module } from "@nestjs/common";
import { CollaborationEnabledGuard } from "../members/collaboration.guard";
import { NotificationSettingsService } from "./notification-settings.service";
import {
  NotificationSettingsController,
  UnsubscribeController,
} from "./notifications.controller";

/** Notification settings. WorldDigests, which sends the emails, is in QueueModule. */
@Module({
  controllers: [NotificationSettingsController, UnsubscribeController],
  providers: [NotificationSettingsService, CollaborationEnabledGuard],
})
export class NotificationsModule {}
