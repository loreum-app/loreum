import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class ImportTemplateQueryDto {
  @ApiPropertyOptional({
    description:
      "The world whose types and fields the spreadsheet has. Leave it out for the built-in types.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  projectSlug?: string;
}

export class CreateImportDto {
  @ApiPropertyOptional({
    description: "The world to import into. Leave it out for a new world.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  projectSlug?: string;

  @ApiPropertyOptional({ description: "The name of a new world" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  worldName?: string;
}
