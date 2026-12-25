import {
  IsBoolean,
  ValidateIf,
  IsString,
  IsOptional,
  IsInt,
  IsNumber,
  IsArray,
  IsEnum,
  MaxLength,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { ExpectedValues } from "../../audit/expected-values";
import { MAX_WRITTEN_DATE } from "../requested-date";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  SecretSectionDto,
  SecretSections,
} from "../../sections/dto/secret-section.dto";
import type { UpdateTimelineEventRequest } from "@loreum/types";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

const SIGNIFICANCE = ["minor", "moderate", "major", "critical"] as const;

export class UpdateTimelineEventDto implements UpdateTimelineEventRequest {
  @ExpectedValues()
  expected?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @SecretSections()
  sections?: SecretSectionDto[];

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional()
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

  @ApiPropertyOptional()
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  endDate?: string | null;

  @ApiPropertyOptional()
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  eraSlug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  entitySlugs?: string[];

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Slug of the location entity where the event is set; null clears it",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  locationSlug?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Slug of the location a journey leaves from; null makes it an ordinary event",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  travelledFromSlug?: string | null;

  @ApiPropertyOptional({
    description: "Hidden from players and the public wiki",
  })
  @IsOptional()
  @IsBoolean()
  @KeepAsSent()
  secret?: boolean;
}
