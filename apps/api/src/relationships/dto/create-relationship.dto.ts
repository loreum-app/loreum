import {
  IsString,
  IsOptional,
  IsObject,
  IsBoolean,
  IsIn,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  RELATIONSHIP_FAMILIES,
  RELATIONSHIP_MEANINGS,
  type CreateRelationshipRequest,
  type RelationshipFamily,
  type RelationshipKind,
  type RelationshipMeaning,
} from "@loreum/types";
import { EntityNameBoundDto } from "../../entities/dto/entity-name.dto";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

export class CreateRelationshipDto implements CreateRelationshipRequest {
  @ApiProperty({ example: "gandalf" })
  @IsString()
  sourceEntitySlug!: string;

  @ApiProperty({ example: "frodo" })
  @IsString()
  targetEntitySlug!: string;

  @ApiProperty({ example: "Mentor of" })
  @IsString()
  label!: string;

  // Optional here only for the deprecated `bidirectional`; prepareLabels
  // refuses a create that ends up without it.
  @ApiProperty({
    example: "Mentored by",
    description:
      "The label read from the target side. Required; send the label again when the relationship reads the same both ways.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  targetLabel?: string | null;

  @ApiPropertyOptional({ enum: ["general", "membership"], default: "general" })
  @IsOptional()
  @IsIn(["general", "membership"])
  kind?: RelationshipKind;

  @ApiPropertyOptional({
    enum: RELATIONSHIP_FAMILIES,
    nullable: true,
    description:
      "What the source is to the target in the family tree, between two characters. Null leaves it to the built-in labels; none keeps the relationship out of the tree.",
  })
  @IsOptional()
  @IsIn(RELATIONSHIP_FAMILIES)
  family?: RelationshipFamily | null;

  @ApiPropertyOptional({
    enum: RELATIONSHIP_MEANINGS,
    nullable: true,
    description:
      "What the source needs, or is strong against, for skill and tech trees and the game data export. Not for a membership.",
  })
  @IsOptional()
  @IsIn(RELATIONSHIP_MEANINGS)
  meaning?: RelationshipMeaning | null;

  @ApiPropertyOptional({
    example: "Gandalf guides Frodo through the early stages of the quest.",
    nullable: true,
  })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: false,
    deprecated: true,
    description:
      "Deprecated: true without a targetLabel gives both sides the same label.",
  })
  @IsOptional()
  @IsBoolean()
  bidirectional?: boolean;

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description: "Where the relationship starts: an event or a date",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  start?: EntityNameBoundDto | null;

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description: "Where the relationship ends: an event or a date",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  end?: EntityNameBoundDto | null;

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
