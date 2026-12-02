import { ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import type { PublicWorldSort } from "@loreum/types";

export const PUBLIC_WORLD_SORTS: readonly PublicWorldSort[] = [
  "updated",
  "active",
  "newest",
  "records",
  "name",
];

export const PUBLIC_WORLDS_PAGE_SIZE = 24;

/** Query parameters of GET /worlds. */
export class ListPublicWorldsQueryDto {
  @ApiPropertyOptional({
    description:
      "Text to find, case-insensitive, in world names, descriptions, and credited names.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({
    enum: PUBLIC_WORLD_SORTS,
    default: "updated",
    description:
      "updated: latest change first. active: most changes in the last 7 days. newest: latest created. records: most entities. name: A to Z.",
  })
  @IsOptional()
  @IsIn(PUBLIC_WORLD_SORTS)
  sort?: PublicWorldSort;

  @ApiPropertyOptional({ default: PUBLIC_WORLDS_PAGE_SIZE, maximum: 60 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  limit?: number;

  @ApiPropertyOptional({
    default: 0,
    description: "Worlds to skip, from a previous page's nextOffset.",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;
}
