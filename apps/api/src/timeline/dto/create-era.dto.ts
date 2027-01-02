import {
  IsBoolean,
  IsString,
  IsOptional,
  IsNumber,
  MinLength,
  MaxLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { TIMELINE_LIMIT } from "@loreum/references";
import { MAX_WRITTEN_DATE } from "../requested-date";
import { IsTypeColor } from "../../common/validation/type-color";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

/** The limits of an era's start and end, for the API's documentation. */
export const ERA_BOUND_LIMITS = `A year from -${TIMELINE_LIMIT.standard} to ${TIMELINE_LIMIT.standard} in the standard calendar, or a value from -${TIMELINE_LIMIT.custom} to ${TIMELINE_LIMIT.custom} in a custom one.`;

export class CreateEraDto {
  @ApiProperty({ example: "The Silence" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: "#3b82f6" })
  @IsOptional()
  @IsTypeColor()
  color?: string;

  @ApiPropertyOptional({
    example: 35800,
    description: `Needed unless startWritten is sent. ${ERA_BOUND_LIMITS}`,
  })
  @IsOptional()
  @IsNumber()
  startDate?: number;

  @ApiPropertyOptional({
    nullable: true,
    example: "1182/m11/14",
    description:
      "What was written as the start: a year, a month, or a day of the world's calendar. The era starts on its first day. null clears it.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  startWritten?: string | null;

  @ApiPropertyOptional({
    example: 35900,
    description: `Needed unless endWritten is sent. ${ERA_BOUND_LIMITS}`,
  })
  @IsOptional()
  @IsNumber()
  endDate?: number;

  @ApiPropertyOptional({
    nullable: true,
    example: "1182/m11/14",
    description: "What was written as the end, like startWritten",
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  endWritten?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({
    description: "Hidden from players and the public wiki",
  })
  @IsOptional()
  @IsBoolean()
  @KeepAsSent()
  secret?: boolean;

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;
}
