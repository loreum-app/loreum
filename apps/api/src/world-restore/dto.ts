import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from "class-validator";
import type {
  RestoreChoices,
  RestoreFlag,
  RestoreHeading,
} from "@loreum/types";

const HEADINGS: RestoreHeading[] = ["back", "away", "changed", "moved", "same"];
const FLAGS: RestoreFlag[] = ["unshared", "readable", "lostPictures"];

export class CreateRestoreDto {
  @ApiPropertyOptional({ description: "The moment to restore the world to" })
  @IsOptional()
  @IsISO8601({ strict: true })
  at?: string;

  @ApiPropertyOptional({
    description: "Or a history entry: the moment just before its change",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  beforeEntryId?: string;
}

export class RestoreChoicesDto implements RestoreChoices {
  @ApiPropertyOptional({
    description: 'By a sitting\'s id: "after" or "before"',
  })
  @IsOptional()
  @IsObject()
  sittings?: RestoreChoices["sittings"];

  @ApiPropertyOptional({
    description: 'By an exposure\'s key: "restore" or "keep"',
  })
  @IsOptional()
  @IsObject()
  texts?: RestoreChoices["texts"];
}

export class ApplyRestoreDto {
  @ApiProperty({ description: "The preview's `seen`" })
  @IsString()
  @MaxLength(200)
  seen!: string;
}

export class RestoreRecordsDto {
  @ApiPropertyOptional({ enum: HEADINGS })
  @IsOptional()
  @IsIn(HEADINGS)
  heading?: RestoreHeading;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  kind?: string;

  @ApiPropertyOptional({ enum: FLAGS })
  @IsOptional()
  @IsIn(FLAGS)
  flag?: RestoreFlag;

  @ApiPropertyOptional({ description: "Part of a record's name" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
