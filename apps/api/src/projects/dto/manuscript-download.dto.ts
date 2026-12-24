import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { ManuscriptDownload } from "@loreum/types";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";

/** The tag in its usual spelling, or as given when it isn't one. */
function canonicalLanguage(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return Intl.getCanonicalLocales(value)[0];
  } catch {
    return "";
  }
}

export class ManuscriptDownloadDto implements ManuscriptDownload {
  @ApiProperty({ description: "The work's slug" })
  @IsString()
  @MaxLength(200)
  work!: string;

  @ApiProperty({ enum: ["docx", "epub"] })
  @IsIn(["docx", "epub"])
  format!: "docx" | "epub";

  @ApiProperty({
    description:
      "standard is a standard manuscript layout and plain is laid out for reading. An EPUB has one layout of its own.",
    enum: ["standard", "plain"],
  })
  @IsIn(["standard", "plain"])
  layout!: "standard" | "plain";

  @ApiProperty({
    description:
      "numbered writes each part's name and number before its title; titles writes the title alone.",
    enum: ["numbered", "titles"],
  })
  @IsIn(["numbered", "titles"])
  headings!: "numbered" | "titles";

  @ApiPropertyOptional({
    description: "The chapters to download. Leave it out for the whole work.",
    type: [String],
    maxItems: 1000,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  chapterIds?: string[];

  @ApiProperty({
    description: "The author name to write in the file; empty for none.",
    maxLength: 200,
  })
  @IsString()
  @MaxLength(200)
  author!: string;

  @ApiProperty({
    description: "The language of the text, as a BCP 47 tag such as en-GB.",
  })
  @Transform(({ value }) => canonicalLanguage(value))
  @IsString()
  @Matches(/^[A-Za-z]{2,3}(-|$)/, {
    message: "language must be a language tag, such as en-GB",
  })
  @MaxLength(35)
  language!: string;
}
