import { IsString, IsOptional, IsArray, MinLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { CreateLoreArticleRequest } from "@loreum/types";
import { IsReferenceSafeName } from "../../references/name-rules";

export class CreateLoreArticleDto implements CreateLoreArticleRequest {
  @ApiProperty({ example: "The One Ring" })
  @IsString()
  @MinLength(1)
  @IsReferenceSafeName()
  title!: string;

  @ApiProperty({ example: "The One Ring was forged by..." })
  @IsString()
  @MinLength(1)
  content!: string;

  @ApiPropertyOptional({ example: "artifacts" })
  @IsOptional()
  @IsString()
  category?: string;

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
}
