import {
  IsString,
  IsOptional,
  IsEnum,
  MinLength,
  MaxLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type {
  CreateProjectRequest,
  ProjectTheme,
  ProjectVisibility,
  WorldKind,
} from "@loreum/types";
import { PROJECT_THEMES } from "./project-theme";
import { WORLD_KINDS } from "./update-project.dto";

const VISIBILITY = ["PRIVATE", "PUBLIC", "UNLISTED"] as const;

export class CreateProjectDto implements CreateProjectRequest {
  @ApiProperty({ example: "Echo Chronicles" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ example: "A world of embodied emotions" })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: VISIBILITY, example: "PRIVATE" })
  @IsOptional()
  @IsEnum(VISIBILITY)
  visibility?: ProjectVisibility;

  @ApiPropertyOptional({ enum: PROJECT_THEMES, example: "loreum" })
  @IsOptional()
  @IsEnum(PROJECT_THEMES)
  theme?: ProjectTheme;

  @ApiPropertyOptional({
    enum: WORLD_KINDS,
    description:
      "A story or a game; decides what members are called (Authors and Readers, or GMs and Players). Defaults to a story, or to the template's kind.",
  })
  @IsOptional()
  @IsEnum(WORLD_KINDS)
  kind?: WorldKind;
}
