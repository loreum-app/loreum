import {
  IsString,
  IsOptional,
  IsBoolean,
  IsEnum,
  MinLength,
  MaxLength,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import type {
  ProjectTheme,
  UpdateProjectRequest,
  WorldKind,
} from "@loreum/types";
import { PROJECT_THEMES } from "./project-theme";

const VISIBILITY = ["PRIVATE", "PUBLIC", "UNLISTED"] as const;
export const WORLD_KINDS = ["STORY", "TABLETOP", "VIDEO_GAME"] as const;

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

  @ApiPropertyOptional({
    enum: WORLD_KINDS,
    description:
      "The world's type: STORY (Authors and Readers), TABLETOP (GMs and Players), or VIDEO_GAME (Designers and Readers). A plain setting: no history entry, no undo.",
  })
  @IsOptional()
  @IsEnum(WORLD_KINDS)
  kind?: WorldKind;

  @ApiPropertyOptional({
    description:
      "Tabletop games only: whether players see the whole sheet of each other's characters. A plain setting: no history entry, no undo.",
  })
  @IsOptional()
  @IsBoolean()
  playersSeePartySheets?: boolean;

  @ApiPropertyOptional({
    description:
      "Tabletop games only: whether players see the whole sheet of characters no player has (NPCs). A plain setting: no history entry, no undo.",
  })
  @IsOptional()
  @IsBoolean()
  playersSeeNpcSheets?: boolean;

  @ApiPropertyOptional({
    description:
      "Whether players or readers can open the storyboard, as far as the public wiki shows it. A plain setting: no history entry, no undo.",
  })
  @IsOptional()
  @IsBoolean()
  playersSeeStoryboard?: boolean;
}
