import { IsIn } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type {
  NotificationLevel,
  UpdateNotificationSettingRequest,
} from "@loreum/types";

const LEVELS: NotificationLevel[] = ["ALL", "REPLIES", "NONE"];

export class UpdateNotificationSettingDto implements UpdateNotificationSettingRequest {
  @ApiProperty({ enum: LEVELS })
  @IsIn(LEVELS)
  level!: NotificationLevel;
}
