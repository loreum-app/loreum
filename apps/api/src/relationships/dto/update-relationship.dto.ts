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
import { ExpectedValues } from "../../audit/expected-values";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  RELATIONSHIP_FAMILIES,
  RELATIONSHIP_MEANINGS,
  type RelationshipFamily,
  type RelationshipKind,
  type RelationshipMeaning,
  type UpdateRelationshipRequest,
} from "@loreum/types";
import { EntityNameBoundDto } from "../../entities/dto/entity-name.dto";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";

export class UpdateRelationshipDto implements UpdateRelationshipRequest {
  @ExpectedValues()
  expected?: Record<string, unknown>;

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
    description:
      'True makes the source the target and the target the source. The labels, the meanings, and everything else stay as they are, so "Blaze needs Ember" becomes "Ember needs Blaze".',
  })
  @IsOptional()
  @IsBoolean()
  @KeepAsSent()
  swapEnds?: boolean;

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
