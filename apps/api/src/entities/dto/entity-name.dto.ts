import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  ValidateIf,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import type {
  EntityNameBoundInput,
  EntityNameInput,
  EntityNamesPatch,
} from "@loreum/types";
import { MAX_ENTITY_NAMES } from "../entity-names";
import { MAX_WRITTEN_DATE } from "../../timeline/requested-date";
import { IsReferenceSafeName } from "../../references/name-rules";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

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

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: "2040-03",
    description:
      'A date less exact than a day, or one in the world\'s own months, as written: "2040-03", "Frostfall 1182", or "1182". Decides over the other date fields.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  dateWritten?: string | null;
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

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;
}

/** A change to one existing name; a field left out keeps its stored value. */
export class EntityNameChangeDto {
  @ApiProperty({ description: "The id of the name to change" })
  @IsString()
  id!: string;

  @ApiPropertyOptional({ example: "Darth Vader" })
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @IsReferenceSafeName()
  name?: string;

  @ApiPropertyOptional()
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  secret?: boolean;

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description: "null opens the start of the period",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  start?: EntityNameBoundDto | null;

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description: "null opens the end of the period",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  end?: EntityNameBoundDto | null;

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;
}

export class EntityNamesPatchDto implements EntityNamesPatch {
  @ApiPropertyOptional({
    type: [EntityNameDto],
    description: "New names, added after the existing ones",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_NAMES)
  @ValidateNested({ each: true })
  @Type(() => EntityNameDto)
  add?: EntityNameDto[];

  @ApiPropertyOptional({
    type: [EntityNameChangeDto],
    description: "Changes to existing names, each by id",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_NAMES)
  @ValidateNested({ each: true })
  @Type(() => EntityNameChangeDto)
  update?: EntityNameChangeDto[];

  @ApiPropertyOptional({
    type: [String],
    description: "Ids of names to delete",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_NAMES)
  @IsString({ each: true })
  remove?: string[];
}
