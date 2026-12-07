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
import type {
  RelationshipKind,
  UpdateRelationshipRequest,
} from "@loreum/types";
import { EntityNameBoundDto } from "../../entities/dto/entity-name.dto";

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
      "The label read from the target side. Empty or null makes the relationship one-way.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  targetLabel?: string | null;

  @ApiPropertyOptional({ enum: ["general", "membership"] })
  @IsOptional()
  @IsIn(["general", "membership"])
  kind?: RelationshipKind;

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
}
