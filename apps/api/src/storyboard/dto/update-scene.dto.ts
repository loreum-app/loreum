import {
  IsString,
  IsOptional,
  IsInt,
  ArrayMaxSize,
  IsArray,
  IsEnum,
  MaxLength,
  Matches,
  Min,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { ExpectedValues } from "../../audit/expected-values";
import {
  SCENE_DRAFT_STATUSES,
  type SceneDraftStatus,
} from "./scene-draft-status";
import { PROSE_MAX } from "../../common/prose-limits";

export class UpdateSceneDto {
  @ExpectedValues()
  expected?: Record<string, unknown>;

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
    maxLength: PROSE_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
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

  @ApiPropertyOptional({
    description:
      "Entity slugs to add to the non-POV cast, keeping everyone already in it. Not with characterSlugs.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  addCharacterSlugs?: string[];

  @ApiPropertyOptional({
    description:
      "Entity slugs to take out of the cast, as a POV character or not. Not with characterSlugs.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  removeCharacterSlugs?: string[];

  @ApiPropertyOptional({
    description:
      "Location slugs to add after the scene's locations. Not with locationSlugs or locationSlug.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  addLocationSlugs?: string[];

  @ApiPropertyOptional({
    description:
      "Location slugs to remove. When the main one goes, the next becomes the main one. Not with locationSlugs or locationSlug.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  removeLocationSlugs?: string[];

  @ApiPropertyOptional({
    description:
      "Plotline slugs to add after the scene's plotlines. Not with plotlineSlugs or plotlineSlug.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  addPlotlineSlugs?: string[];

  @ApiPropertyOptional({
    description:
      "Plotline slugs to remove. When the main one goes, the next becomes the main one. Not with plotlineSlugs or plotlineSlug.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  removePlotlineSlugs?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  locationSlug?: string | null;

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
  timelineEventId?: string | null;

  @ApiPropertyOptional({ description: "Scene-specific style notes" })
  @IsOptional()
  @IsString()
  styleNotes?: string | null;
}
