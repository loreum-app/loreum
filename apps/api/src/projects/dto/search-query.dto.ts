import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from "class-validator";
import { EntityType } from "../../../generated/prisma/client";

/** Query parameters of GET /projects/:slug/search. */
export class SearchQueryDto {
  @ApiPropertyOptional({
    description:
      "Text to find, case-insensitive. Empty or missing lists records in order.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({
    example: "entity,lore",
    description:
      "Comma-separated content kinds: entity, lore, timeline, scene. Unknown kinds are ignored; none means all.",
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
}
