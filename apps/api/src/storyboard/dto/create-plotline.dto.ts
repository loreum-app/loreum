import {
  IsIn,
  IsString,
  IsOptional,
  MinLength,
  ValidateIf,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  BUILT_IN_PLOT_STRUCTURE_KEYS,
  type BuiltInPlotStructureKey,
  type CreatePlotlineRequest,
} from "@loreum/types";

export class CreatePlotlineDto implements CreatePlotlineRequest {
  @ApiProperty({ example: "The Quest for the Ring" })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  thematicStatement?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  parentPlotlineSlug?: string;

  @ApiPropertyOptional({
    enum: BUILT_IN_PLOT_STRUCTURE_KEYS,
    description:
      "Starts the plotline with a plot point for each beat. Not with structureId",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(BUILT_IN_PLOT_STRUCTURE_KEYS)
  builtInStructure?: BuiltInPlotStructureKey;

  @ApiPropertyOptional({
    description: "The same from one of the writer's own structures, by id",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  structureId?: string;
}
