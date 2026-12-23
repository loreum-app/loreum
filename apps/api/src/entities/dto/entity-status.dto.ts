import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  ValidateIf,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { EntityStatusesPatch, EntityStatusInput } from "@loreum/types";
import { MAX_ENTITY_STATUSES, MAX_STATUS_LENGTH } from "../entity-statuses";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

/**
 * One status change. The service checks that the event is in the world and
 * that only a change whose event was deleted omits eventId.
 */
export class EntityStatusDto implements EntityStatusInput {
  @ApiProperty({ example: "Deceased" })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_STATUS_LENGTH)
  status!: string;

  @ApiPropertyOptional({
    description:
      "The timeline event where the status takes effect. Required for a new change; a change sent by id without one stays where it is.",
  })
  @IsOptional()
  @IsString()
  eventId?: string | null;

  @ApiPropertyOptional({ description: "Never shown on the public wiki" })
  @IsOptional()
  @IsBoolean()
  secret?: boolean;

  @ApiPropertyOptional({
    description:
      "An existing change's id; the change is updated in place and keeps its id. Required to keep a change whose event was deleted.",
  })
  @IsOptional()
  @IsString()
  id?: string;

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;
}

/** A change to one existing status change; a field left out keeps its value. */
export class EntityStatusChangeDto {
  @ApiProperty({ description: "The id of the status change to change" })
  @IsString()
  id!: string;

  @ApiPropertyOptional({ example: "Deceased" })
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_STATUS_LENGTH)
  status?: string;

  @ApiPropertyOptional({ description: "Moves the change to this event" })
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  eventId?: string;

  @ApiPropertyOptional()
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  secret?: boolean;

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;
}

export class EntityStatusesPatchDto implements EntityStatusesPatch {
  @ApiPropertyOptional({
    type: [EntityStatusDto],
    description: "New status changes, each with an eventId",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_STATUSES)
  @ValidateNested({ each: true })
  @Type(() => EntityStatusDto)
  add?: EntityStatusDto[];

  @ApiPropertyOptional({
    type: [EntityStatusChangeDto],
    description: "Changes to existing status changes, each by id",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_STATUSES)
  @ValidateNested({ each: true })
  @Type(() => EntityStatusChangeDto)
  update?: EntityStatusChangeDto[];

  @ApiPropertyOptional({
    type: [String],
    description: "Ids of status changes to delete",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_STATUSES)
  @IsString({ each: true })
  remove?: string[];
}
