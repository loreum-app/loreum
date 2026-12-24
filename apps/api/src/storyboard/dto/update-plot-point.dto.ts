import {
  IsString,
  IsOptional,
  IsInt,
  IsArray,
  IsNumber,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { ExpectedValues } from "../../audit/expected-values";
import { PLOT_STRUCTURE_LIMITS } from "@loreum/types";
import { KeepAsSent } from "../../common/validation/keep-as-sent";

export class UpdatePlotPointDto {
  @ExpectedValues()
  expected?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  label?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "What the beat is for, as plain text; authors only",
  })
  @IsOptional()
  @IsString()
  @MaxLength(PLOT_STRUCTURE_LIMITS.guidance)
  guidance?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    maximum: 1,
    description: "Where the beat usually falls in the story, from 0 to 1",
  })
  @IsOptional()
  @KeepAsSent()
  @IsNumber()
  @Min(0)
  @Max(1)
  targetPosition?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sequenceNumber?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sceneId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  timelineEventId?: string | null;

  @ApiPropertyOptional({ description: "Entity slugs for this beat" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  entitySlugs?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locationSlug?: string | null;
}
