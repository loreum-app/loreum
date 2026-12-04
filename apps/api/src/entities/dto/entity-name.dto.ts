import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import type { EntityNameBoundInput, EntityNameInput } from "@loreum/types";
import { IsReferenceSafeName } from "../../references/name-rules";

/**
 * One end of an other name's period. The service checks that exactly one of
 * eventId and a date is given, and that the date fits the world's calendar.
 */
export class EntityNameBoundDto implements EntityNameBoundInput {
  @ApiPropertyOptional({ description: "A timeline event in this world" })
  @IsOptional()
  @IsString()
  eventId?: string | null;

  @ApiPropertyOptional({
    example: "2071-03-05",
    description:
      "ISO date for the standard calendar; a display label for a custom one",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  date?: string | null;

  @ApiPropertyOptional({
    example: 35421,
    description: "Position on a custom calendar; required there",
  })
  @IsOptional()
  @IsNumber()
  dateValue?: number | null;
}

export class EntityNameDto implements EntityNameInput {
  @ApiPropertyOptional({
    description:
      "An existing name's id; the name is updated in place, even when renamed",
  })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ example: "Darth Vader" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @IsReferenceSafeName()
  name!: string;

  @ApiPropertyOptional({ description: "Never shown on the public wiki" })
  @IsOptional()
  @IsBoolean()
  secret?: boolean;

  @ApiPropertyOptional({ type: EntityNameBoundDto, nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  start?: EntityNameBoundDto | null;

  @ApiPropertyOptional({ type: EntityNameBoundDto, nullable: true })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  end?: EntityNameBoundDto | null;
}
