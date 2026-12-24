import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import type {
  WorldBibleAudience,
  WorldBiblePictures,
  WorldBibleRequest,
} from "@loreum/types";

const AUDIENCES: readonly WorldBibleAudience[] = [
  "players",
  "public",
  "authors",
];
const PICTURES: readonly WorldBiblePictures[] = ["none", "main", "all"];

export class WorldBibleQueryDto implements WorldBibleRequest {
  @ApiPropertyOptional({
    enum: AUDIENCES,
    description:
      "Whose copy to make, for authors only: players (the default) or public, by the rules that decide what they can read, or authors, which includes every secret.",
  })
  @IsOptional()
  @IsIn(AUDIENCES)
  audience?: WorldBibleAudience;

  @ApiPropertyOptional({
    description:
      "What to leave out, separated by commas: keys from `available`, and facts, backstory, notes, or relationships.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  without?: string;

  @ApiPropertyOptional({ enum: PICTURES, description: "main by default." })
  @IsOptional()
  @IsIn(PICTURES)
  pictures?: WorldBiblePictures;

  @ApiPropertyOptional({ description: "Which part of a large bible, from 1." })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  part?: number;
}
