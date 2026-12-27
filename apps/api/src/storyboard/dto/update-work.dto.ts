import {
  IsBoolean,
  IsString,
  IsOptional,
  IsEnum,
  MinLength,
  MaxLength,
  ValidateIf,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { ExpectedValues } from "../../audit/expected-values";
import type { WorkFormat } from "@loreum/types";
import { WORK_FORMATS } from "./work-format";

const WORK_STATUS = [
  "concept",
  "outlining",
  "drafting",
  "revision",
  "complete",
] as const;

export class UpdateWorkDto {
  @ExpectedValues()
  expected?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  synopsis?: string;

  @ApiPropertyOptional({ enum: WORK_STATUS })
  @IsOptional()
  @IsEnum(WORK_STATUS)
  status?: "concept" | "outlining" | "drafting" | "revision" | "complete";

  @ApiPropertyOptional({
    enum: WORK_FORMATS,
    description:
      "What the work is, which names its parts: a novel has chapters, a film acts, a TV season episodes, a game missions, a campaign adventures. Changing it keeps the outline and the writing.",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(WORK_FORMATS)
  format?: WorkFormat;

  @ApiPropertyOptional({
    description: "Show the scenes' manuscript text on the public wiki",
  })
  @IsOptional()
  @IsBoolean()
  publishManuscript?: boolean;
}
