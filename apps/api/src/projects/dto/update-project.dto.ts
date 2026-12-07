import {
  IsString,
  IsOptional,
  IsBoolean,
  IsEnum,
  MinLength,
  MaxLength,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import type { ProjectTheme, UpdateProjectRequest } from "@loreum/types";
import { PROJECT_THEMES } from "./project-theme";

const VISIBILITY = ["PRIVATE", "PUBLIC", "UNLISTED"] as const;

export class UpdateProjectDto implements UpdateProjectRequest {
  @ApiPropertyOptional({ example: "Echo Chronicles" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: "A world of embodied emotions" })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: VISIBILITY, example: "PUBLIC" })
  @IsOptional()
  @IsEnum(VISIBILITY)
  visibility?: "PRIVATE" | "PUBLIC" | "UNLISTED";

  @ApiPropertyOptional({
    enum: PROJECT_THEMES,
    example: "loreum",
    description:
      "The look of the workspace and public wiki. A plain setting: no history entry, no undo.",
  })
  @IsOptional()
  @IsEnum(PROJECT_THEMES)
  theme?: ProjectTheme;

  @ApiPropertyOptional({
    description:
      "Whether characters show pronouns. A plain setting: no history entry, no undo.",
  })
  @IsOptional()
  @IsBoolean()
  usePronouns?: boolean;
}
