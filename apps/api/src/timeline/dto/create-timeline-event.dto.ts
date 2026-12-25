import {
  IsBoolean,
  IsString,
  IsOptional,
  IsInt,
  IsNumber,
  IsArray,
  IsEnum,
  MaxLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { MAX_WRITTEN_DATE } from "../requested-date";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  SecretSectionDto,
  SecretSections,
} from "../../sections/dto/secret-section.dto";
import type { CreateTimelineEventRequest } from "@loreum/types";
import { IsReferenceSafeName } from "../../references/name-rules";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

const SIGNIFICANCE = ["minor", "moderate", "major", "critical"] as const;

export class CreateTimelineEventDto implements CreateTimelineEventRequest {
  @ApiProperty({ example: "Battle of Helm's Deep" })
  @IsString()
  @IsReferenceSafeName()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @SecretSections()
  sections?: SecretSectionDto[];

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;

  @ApiPropertyOptional({
    example: "TA 3019-03-03",
    description:
      "An ISO date in a standard calendar, a date in words in a custom one with months, and a label in another custom one. Needed unless dateWritten or dateValue is sent.",
  })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({
    example: 1,
    description:
      "Orders events that start at the same place, and undated events. Defaults to after every existing event.",
  })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodStart?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  periodEnd?: string;

  @ApiPropertyOptional({ enum: SIGNIFICANCE })
  @IsOptional()
  @IsEnum(SIGNIFICANCE)
  significance?: "minor" | "moderate" | "major" | "critical";

  @ApiPropertyOptional({
    example: 35421.5,
    description: "Numeric date value for gantt mapping",
  })
  @IsOptional()
  @IsNumber()
  dateValue?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    example: "1182/m11/14",
    description:
      "What was written as the date: a year, a month, or a day of the world's calendar. It decides where the date is on the timeline. null clears it.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  dateWritten?: string | null;

  @ApiPropertyOptional({
    description: "End date string (for standard calendar)",
  })
  @IsOptional()
  @IsString()
  endDate?: string | null;

  @ApiPropertyOptional({
    description: "Numeric end date value (for custom timeline)",
  })
  @IsOptional()
  @IsNumber()
  endDateValue?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    example: "1182/m11/14",
    description: "What was written as the end date; see dateWritten",
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  endDateWritten?: string | null;

  @ApiPropertyOptional({ description: "Era slug to associate with" })
  @IsOptional()
  @IsString()
  eraSlug?: string;

  @ApiPropertyOptional({ example: ["aragorn", "legolas"] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  entitySlugs?: string[];

  @ApiPropertyOptional({
    example: "helms-deep",
    description: "Slug of the location entity where the event is set",
  })
  @IsOptional()
  @IsString()
  locationSlug?: string;

  @ApiPropertyOptional({
    example: "rivendell",
    description:
      "Makes the event a journey: slug of the location it leaves from at its start. locationSlug is where it arrives at its end; a journey needs both and an end date.",
  })
  @IsOptional()
  @IsString()
  travelledFromSlug?: string;

  @ApiPropertyOptional({
    description: "Hidden from players and the public wiki",
  })
  @IsOptional()
  @IsBoolean()
  @KeepAsSent()
  secret?: boolean;
}
