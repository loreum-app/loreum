import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Max,
  Min,
} from "class-validator";
import { EntityType } from "../../../generated/prisma/client";

/** Query parameters of GET /projects/:slug/search. */
export class SearchQueryDto {
  @ApiPropertyOptional({
    description:
      "Words to find. A record matches when its names and texts have all of them; the beginning of a word is enough. Empty or missing lists records in order.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({
    example: "entity,lore",
    description:
      "Comma-separated kinds: entity, lore, quest, conversation, timeline, era, scene, chapter, work, plotline, plot_point, plot_structure, map, relationship, note, tag, style_guide. Unknown kinds are ignored; none means all.",
  })
  @IsOptional()
  @IsString()
  types?: string;

  @ApiPropertyOptional({
    enum: EntityType,
    description:
      "Only entities of this built-in type. Results of other kinds are unaffected.",
  })
  @IsOptional()
  @IsEnum(EntityType)
  entityType?: EntityType;

  @ApiPropertyOptional({
    example: "spells",
    description:
      'Only items of the custom type with this slug, or "none" for items with no custom type. Implies entityType=ITEM.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  itemType?: string;

  @ApiPropertyOptional({
    description: "Most results to return; values above 100 return 100.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  limit?: number;

  @ApiPropertyOptional({
    description: "How many results to leave out first, for the next page.",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  offset?: number;
}
