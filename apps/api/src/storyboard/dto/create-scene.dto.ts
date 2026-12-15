import {
  IsString,
  IsOptional,
  IsInt,
  IsArray,
  IsEnum,
  MaxLength,
  Min,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { CreateSceneRequest } from "@loreum/types";
import {
  SCENE_DRAFT_STATUSES,
  type SceneDraftStatus,
} from "./scene-draft-status";
import { PROSE_MAX } from "../../common/prose-limits";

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
    maxLength: PROSE_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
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

  @ApiPropertyOptional({
    description:
      "Every location of the scene, main first; replaces them all, [] clears. Not with locationSlug.",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  locationSlugs?: string[];

  @ApiPropertyOptional({
    description:
      "Every plotline of the scene, main first; replaces them all, [] clears. Not with plotlineSlug.",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  plotlineSlugs?: string[];

  @ApiPropertyOptional({
    description:
      "Every POV character of the scene; replaces them all, [] clears. Not with povCharacterSlug.",
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  povCharacterSlugs?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  timelineEventId?: string;

  @ApiPropertyOptional({ description: "Scene-specific style notes" })
  @IsOptional()
  @IsString()
  styleNotes?: string;
}
