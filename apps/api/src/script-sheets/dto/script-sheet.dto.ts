import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";
import type { MarkScriptSheetRequest, ScriptSheetOptions } from "@loreum/types";
import { IsLanguage, languageCode } from "../languages";

const ID_LENGTH = 40;

export class ScriptSheetQueryDto implements ScriptSheetOptions {
  @ApiPropertyOptional({
    description:
      "A language code such as fr or pt-BR, for a translation sheet. Without it, the voice script.",
  })
  @IsOptional()
  @Transform(({ value }) => languageCode(value) ?? (value as unknown))
  @IsLanguage()
  language?: string;

  @ApiPropertyOptional({
    description:
      "Only what one speaker says: a record's id, narrator, or player.",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(ID_LENGTH)
  speaker?: string;

  @ApiPropertyOptional({
    description: "Only the quest with this id and the conversations it uses.",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(ID_LENGTH)
  quest?: string;

  @ApiPropertyOptional({
    description: "Only the conversation with this id.",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(ID_LENGTH)
  conversation?: string;
}

export class ScriptSheetFileQueryDto extends ScriptSheetQueryDto {
  @ApiPropertyOptional({
    description:
      "changes leaves out the texts that are the same as when they were last marked. Defaults to all.",
    enum: ["all", "changes"],
  })
  @IsOptional()
  @IsIn(["all", "changes"])
  rows?: "all" | "changes";

  @ApiPropertyOptional({
    description:
      "omit leaves out the names of secret speakers and the notes on how characters speak. Defaults to include.",
    enum: ["include", "omit"],
  })
  @IsOptional()
  @IsIn(["include", "omit"])
  secrets?: "include" | "omit";
}

export class MarkScriptSheetDto
  extends ScriptSheetQueryDto
  implements MarkScriptSheetRequest
{
  /** The version of the summary that showed what is marked. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  version!: string;
}

export class SaveTranslationsDto {
  /** The version of the review that is saved. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  version!: string;

  @ApiPropertyOptional({
    description:
      "include also saves the translations whose variables, tags, or formatting marks don't match. Defaults to omit.",
    enum: ["include", "omit"],
  })
  @IsOptional()
  @IsIn(["include", "omit"])
  mismatched?: "include" | "omit";
}
