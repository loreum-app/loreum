import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Transform, Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  PLOT_STRUCTURE_LIMITS,
  type CreatePlotStructureRequest,
  type PlotBeatInput,
  type UpdatePlotStructureRequest,
} from "@loreum/types";
import { KeepAsSent } from "../../common/validation/keep-as-sent";

const Trimmed = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  );

export class PlotBeatDto implements PlotBeatInput {
  @ApiProperty({ example: "Midpoint" })
  @Trimmed()
  @IsString()
  @MinLength(1)
  @MaxLength(PLOT_STRUCTURE_LIMITS.beatName)
  name!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "What the beat is for, as plain text",
  })
  @IsOptional()
  @IsString()
  @MaxLength(PLOT_STRUCTURE_LIMITS.guidance)
  guidance?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    maximum: 1,
    example: 0.5,
    description:
      "Where the beat usually falls in the story, from 0 to 1; null for a step with no place in it",
  })
  @IsOptional()
  @KeepAsSent()
  @IsNumber()
  @Min(0)
  @Max(1)
  targetPosition?: number | null;
}

export class CreatePlotStructureDto implements CreatePlotStructureRequest {
  @ApiProperty({ example: "My heist outline" })
  @Trimmed()
  @IsString()
  @MinLength(1)
  @MaxLength(PLOT_STRUCTURE_LIMITS.name)
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(PLOT_STRUCTURE_LIMITS.description)
  description?: string | null;

  @ApiProperty({
    description: "The plotline whose plot points become the structure's beats",
  })
  @IsString()
  @MinLength(1)
  plotlineSlug!: string;
}

export class UpdatePlotStructureDto implements UpdatePlotStructureRequest {
  @ApiPropertyOptional()
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @Trimmed()
  @IsString()
  @MinLength(1)
  @MaxLength(PLOT_STRUCTURE_LIMITS.name)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(PLOT_STRUCTURE_LIMITS.description)
  description?: string | null;

  @ApiPropertyOptional({
    type: [PlotBeatDto],
    description: "Every beat, in order; replaces them all",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PLOT_STRUCTURE_LIMITS.beats)
  @ValidateNested({ each: true })
  @Type(() => PlotBeatDto)
  beats?: PlotBeatDto[];
}
