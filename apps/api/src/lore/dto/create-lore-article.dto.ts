import {
  IsBoolean,
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  SecretSectionDto,
  SecretSections,
} from "../../sections/dto/secret-section.dto";
import { PROSE_MAX } from "../../common/prose-limits";
import { CATEGORY_NAME_MAX } from "./lore-category.dto";
import { INFOBOX_LIMITS, LoreInfoboxFieldDto } from "./lore-infobox-field.dto";
import type { CreateLoreArticleRequest } from "@loreum/types";
import { IsReferenceSafeName } from "../../references/name-rules";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

export class CreateLoreArticleDto implements CreateLoreArticleRequest {
  @ApiProperty({ example: "The One Ring" })
  @IsString()
  @MinLength(1)
  @IsReferenceSafeName()
  title!: string;

  @ApiProperty({
    example: "The One Ring was forged by...",
    maxLength: PROSE_MAX,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(PROSE_MAX)
  content!: string;

  @SecretSections()
  sections?: SecretSectionDto[];

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;

  @ApiPropertyOptional({
    example: "Artifacts",
    description:
      "Category name, matched ignoring case. An unknown name creates the category; null leaves the article uncategorized.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(CATEGORY_NAME_MAX)
  category?: string | null;

  @ApiPropertyOptional({ example: ["sauron", "frodo"] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  entitySlugs?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  parentArticleSlug?: string | null;

  @ApiPropertyOptional({
    description:
      "The timeline event the article is about; the timeline lists the article there. null clears it.",
  })
  @IsOptional()
  @IsString()
  timelineEventId?: string | null;

  @ApiPropertyOptional({
    description:
      "Slug of the era the article is about; the timeline lists the article with the era. null clears it.",
  })
  @IsOptional()
  @IsString()
  eraSlug?: string | null;

  @ApiPropertyOptional({
    type: [LoreInfoboxFieldDto],
    description:
      "Label/value facts shown beside the article; replaces the whole list.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(INFOBOX_LIMITS.fields)
  @ValidateNested({ each: true })
  @Type(() => LoreInfoboxFieldDto)
  infobox?: LoreInfoboxFieldDto[];

  @ApiPropertyOptional({
    description: "Hidden from players and the public wiki",
  })
  @IsOptional()
  @IsBoolean()
  @KeepAsSent()
  secret?: boolean;
}
