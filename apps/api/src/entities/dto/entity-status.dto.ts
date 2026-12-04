import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { EntityStatusInput } from "@loreum/types";
import { MAX_STATUS_LENGTH } from "../entity-statuses";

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
}
