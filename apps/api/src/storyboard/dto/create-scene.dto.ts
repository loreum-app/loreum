import {
  IsString,
  IsOptional,
  IsInt,
  IsArray,
  IsEnum,
  Min,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { CreateSceneRequest } from "@loreum/types";
import {
  SCENE_DRAFT_STATUSES,
  type SceneDraftStatus,
} from "./scene-draft-status";

export class CreateSceneDto implements CreateSceneRequest {
  @ApiProperty()
  @IsString()
  chapterId!: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  sequenceNumber!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: "The scene's manuscript prose (Markdown)",
  })
  @IsOptional()
  @IsString()
  content?: string;

  @ApiPropertyOptional({ enum: SCENE_DRAFT_STATUSES, default: "outline" })
  @IsOptional()
  @IsEnum(SCENE_DRAFT_STATUSES)
  draftStatus?: SceneDraftStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  plotlineSlug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  povCharacterSlug?: string;

  @ApiPropertyOptional({ description: "Non-POV character entity slugs" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  characterSlugs?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locationSlug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  timelineEventId?: string;

  @ApiPropertyOptional({ description: "Scene-specific style notes" })
  @IsOptional()
  @IsString()
  styleNotes?: string;
}
