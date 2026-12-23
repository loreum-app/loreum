import { applyDecorators } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from "class-validator";
import { SECTION_LIMITS, type SecretSectionInput } from "@loreum/types";

export class SecretSectionDto implements SecretSectionInput {
  @ApiProperty({
    description:
      "20 to 32 lower-case letters and digits, made by the client for a new section",
  })
  @IsString()
  @MaxLength(32)
  id!: string;

  @ApiProperty({
    description: "The field whose text holds the section's marker",
    example: "description",
  })
  @IsString()
  @MaxLength(40)
  field!: string;

  @ApiProperty({
    description: "Markdown",
    maxLength: SECTION_LIMITS.bodyLength,
  })
  @IsString()
  @MaxLength(SECTION_LIMITS.bodyLength)
  body!: string;
}

/** The `sections` property of a record whose text can hold secret sections. */
export const SecretSections = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: [SecretSectionDto],
      description:
        "Secret sections of the text, each where its marker line `<!-- loreum:section <id> -->` is. A section listed here is deleted when the text sent for its field lacks its marker. A section left out is kept with its words, and its marker is put back when the text lacks it.",
    }),
    IsOptional(),
    IsArray(),
    ArrayMaxSize(SECTION_LIMITS.listed),
    ValidateNested({ each: true }),
    Type(() => SecretSectionDto),
  );
