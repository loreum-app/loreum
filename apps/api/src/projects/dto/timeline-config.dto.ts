import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { CALENDAR_LIMITS } from "@loreum/references";
import type { CalendarDateChange } from "@loreum/types";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import { MAX_WRITTEN_DATE } from "../../timeline/requested-date";
import type { TimelineConfigInput } from "../projects.service";

const MODES = ["standard", "custom"];
const ZERO_SIDES = ["before", "after"];

class PublicUntilDto {
  @ApiPropertyOptional({ type: String, nullable: true, example: "2071-03-05" })
  @KeepAsSent()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  date?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1182 })
  @KeepAsSent()
  @IsOptional()
  @IsNumber()
  dateValue?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: "Frostfall 1182",
  })
  @KeepAsSent()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  dateWritten?: string | null;
}

class DateChangeDto implements CalendarDateChange {
  @ApiProperty({ description: "The id of a month that the calendar removes" })
  @KeepAsSent()
  @IsString()
  from!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The id of the month its dates move to; null leaves them with only their year",
  })
  @KeepAsSent()
  @ValidateIf((change: DateChangeDto) => change.to !== null)
  @IsString()
  to!: string | null;
}

class MapRangeDto {
  @ApiProperty()
  @KeepAsSent()
  @IsNumber()
  start!: number;

  @ApiProperty()
  @KeepAsSent()
  @IsNumber()
  end!: number;
}

/** The body of a save and of a preview. The service checks the calendar. */
export class TimelineConfigDto implements TimelineConfigInput {
  @ApiPropertyOptional({ enum: MODES })
  @IsOptional()
  @IsIn(MODES)
  timelineMode?: string;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @KeepAsSent()
  @IsOptional()
  @IsNumber()
  timelineStart?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @KeepAsSent()
  @IsOptional()
  @IsNumber()
  timelineEnd?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: "Year " })
  @KeepAsSent()
  @IsOptional()
  @IsString()
  timelineLabelPrefix?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: " AE" })
  @KeepAsSent()
  @IsOptional()
  @IsString()
  timelineLabelSuffix?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @KeepAsSent()
  @IsOptional()
  @IsString()
  timelineBeforeZeroPrefix?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: " BBY" })
  @KeepAsSent()
  @IsOptional()
  @IsString()
  timelineBeforeZeroSuffix?: string | null;

  @ApiPropertyOptional({ enum: ZERO_SIDES })
  @IsOptional()
  @IsIn(ZERO_SIDES, {
    message: 'timelineZeroSide must be "before" or "after".',
  })
  timelineZeroSide?: string;

  @ApiPropertyOptional({
    type: Object,
    nullable: true,
    description:
      "The months, weekdays, seasons, and moons of a custom calendar; null goes back to plain numbers",
  })
  @KeepAsSent()
  @IsOptional()
  timelineCalendar?: unknown;

  @ApiPropertyOptional({
    description:
      "The version read with the calendar that is replaced or removed",
  })
  @KeepAsSent()
  @IsOptional()
  @IsString()
  calendarVersion?: string;

  @ApiPropertyOptional({ type: [DateChangeDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CALENDAR_LIMITS.parts)
  @ValidateNested({ each: true })
  @Type(() => DateChangeDto)
  dateChanges?: DateChangeDto[];

  @ApiPropertyOptional({
    description: "The digest of the review that the author accepted",
  })
  @KeepAsSent()
  @IsOptional()
  @IsString()
  acceptedPreview?: string;

  @ApiPropertyOptional({
    type: PublicUntilDto,
    nullable: true,
    description:
      "The date up to which the public wiki shows the story; null shows everything",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => PublicUntilDto)
  publicUntil?: PublicUntilDto | null;

  @ApiPropertyOptional({
    type: MapRangeDto,
    nullable: true,
    description:
      "The range the relationship map's time slider opens at; null opens it at the whole timeline",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => MapRangeDto)
  mapRange?: MapRangeDto | null;
}
