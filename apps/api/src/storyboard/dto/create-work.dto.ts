import {
  IsString,
  IsOptional,
  IsInt,
  IsEnum,
  MinLength,
  ValidateIf,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { CreateWorkRequest, WorkFormat } from "@loreum/types";
import { WORK_FORMATS } from "./work-format";

const WORK_STATUS = [
  "concept",
  "outlining",
  "drafting",
  "revision",
  "complete",
] as const;

export class CreateWorkDto implements CreateWorkRequest {
  @ApiProperty({ example: "The Fellowship of the Ring" })
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  chronologicalOrder!: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  releaseOrder!: number;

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
      "What the work is, which names its parts: a novel has chapters, a film acts, a TV season episodes, a game missions, a campaign adventures. Default NOVEL.",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(WORK_FORMATS)
  format?: WorkFormat;
}
