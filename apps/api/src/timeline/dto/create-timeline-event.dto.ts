import {
  IsBoolean,
  IsString,
  IsOptional,
  IsInt,
  IsNumber,
  IsArray,
  IsEnum,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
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

  @ApiProperty({ example: "TA 3019-03-03" })
  @IsString()
  date!: string;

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
  dateValue?: number;

  @ApiPropertyOptional({
    description: "End date string (for standard calendar)",
  })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({
    description: "Numeric end date value (for custom timeline)",
  })
  @IsOptional()
  @IsNumber()
  endDateValue?: number;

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
