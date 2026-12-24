import { IsString, IsOptional, IsIn } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { ExpectedValues } from "../../audit/expected-values";
import type { UpdateStyleGuideRequest } from "@loreum/types";

const POV_VALUES = [
  "first",
  "second",
  "third-limited",
  "third-omniscient",
] as const;
const TENSE_VALUES = ["past", "present"] as const;

export class UpdateStyleGuideDto implements UpdateStyleGuideRequest {
  @ExpectedValues()
  expected?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: POV_VALUES })
  @IsOptional()
  @IsString()
  @IsIn(POV_VALUES)
  pov?: string | null;

  @ApiPropertyOptional({ enum: TENSE_VALUES })
  @IsOptional()
  @IsString()
  @IsIn(TENSE_VALUES)
  tense?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  voice?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  tone?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  pacing?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dialogueRules?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  proseStyle?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  vocabulary?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  customRules?: string | null;
}
