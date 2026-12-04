import {
  IsString,
  IsOptional,
  IsInt,
  IsArray,
  IsEnum,
  Matches,
  Min,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  SCENE_DRAFT_STATUSES,
  type SceneDraftStatus,
} from "./scene-draft-status";

export class UpdateSceneDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  sequenceNumber?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional({
    description: "The scene's manuscript prose (Markdown)",
  })
  @IsOptional()
  @IsString()
  content?: string | null;

  @ApiPropertyOptional({ enum: SCENE_DRAFT_STATUSES })
  @IsOptional()
  @IsEnum(SCENE_DRAFT_STATUSES)
  draftStatus?: SceneDraftStatus;

  @ApiPropertyOptional({
    description:
      "SHA-256 (hex) of the content this edit started from; the save is refused with 409 if the stored content changed since",
  })
  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/)
  baseContentHash?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  plotlineSlug?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  povCharacterSlug?: string | null;

  @ApiPropertyOptional({ description: "Non-POV character entity slugs" })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  characterSlugs?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locationSlug?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  timelineEventId?: string | null;

  @ApiPropertyOptional({ description: "Scene-specific style notes" })
  @IsOptional()
  @IsString()
  styleNotes?: string | null;
}
