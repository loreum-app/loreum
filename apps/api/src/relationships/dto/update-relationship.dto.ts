import {
  IsString,
  IsOptional,
  IsObject,
  IsBoolean,
  IsIn,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  RELATIONSHIP_FAMILIES,
  type RelationshipFamily,
  type RelationshipKind,
  type UpdateRelationshipRequest,
} from "@loreum/types";
import { EntityNameBoundDto } from "../../entities/dto/entity-name.dto";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

export class UpdateRelationshipDto implements UpdateRelationshipRequest {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  label?: string;

  // No @MaxLength here: prepareLabels applies the 100-character rule only to
  // a changed label, so an unchanged longer one can be resent.
  @ApiPropertyOptional({
    nullable: true,
    description:
      "The label read from the target side. A write that changes either label must leave both non-empty. Null is accepted only on an older relationship that has no other-side label and keeps none.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  targetLabel?: string | null;

  @ApiPropertyOptional({ enum: ["general", "membership"] })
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

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({
    deprecated: true,
    description:
      "Deprecated: true without a targetLabel gives both sides the same label. false is ignored.",
  })
  @IsOptional()
  @IsBoolean()
  bidirectional?: boolean;

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description: "Where the relationship starts; null makes it open",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  start?: EntityNameBoundDto | null;

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description: "Where the relationship ends; null makes it open",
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
