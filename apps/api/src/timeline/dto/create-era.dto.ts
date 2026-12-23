import {
  IsBoolean,
  IsString,
  IsOptional,
  IsNumber,
  MinLength,
  MaxLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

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
  @IsString()
  color?: string;

  @ApiProperty({ example: 35800 })
  @IsNumber()
  startDate!: number;

  @ApiProperty({ example: 35900 })
  @IsNumber()
  endDate!: number;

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
