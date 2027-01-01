import {
  IsBoolean,
  ArrayMaxSize,
  IsString,
  IsOptional,
  IsArray,
  IsEnum,
  IsObject,
  ValidateIf,
  ValidateNested,
  MinLength,
  MaxLength,
} from "class-validator";
import { Type } from "class-transformer";
import { EntityNameDto } from "./entity-name.dto";
import { MAX_ENTITY_NAMES } from "../entity-names";
import { EntityStatusDto } from "./entity-status.dto";
import { MAX_ENTITY_STATUSES } from "../entity-statuses";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  SecretSectionDto,
  SecretSections,
} from "../../sections/dto/secret-section.dto";
import type { CreateEntityRequest } from "@loreum/types";
import { IsReferenceSafeName } from "../../references/name-rules";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";
import { PROSE_MAX } from "../../common/prose-limits";
import { SUMMARY_MAX } from "../../common/text-limits";

const ENTITY_TYPES = ["CHARACTER", "LOCATION", "ORGANIZATION", "ITEM"] as const;

class CharacterFieldsDto {
  /** Deprecated: use the entity's `statuses`. Still accepted. */
  @ApiPropertyOptional({
    deprecated: true,
    description: "Deprecated: use the entity's statuses",
  })
  @IsOptional()
  @IsString()
  status?: string;
  @IsOptional() @IsString() species?: string;
  @IsOptional() @IsString() age?: string;
  /** Free text; null or empty clears it. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(60)
  gender?: string | null;
  /** Refused while the world has "Use pronouns" off. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(60)
  pronouns?: string | null;
  @IsOptional() @IsString() role?: string;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}

class LocationFieldsDto {
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() condition?: string;
  @IsOptional() @IsString() mapId?: string;
  /** A minor place on a map: drawn as a dot, left out of lists of places. */
  @IsOptional() @IsBoolean() waypoint?: boolean;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}

class OrganizationFieldsDto {
  @IsOptional() @IsString() ideology?: string;
  @IsOptional() @IsString() territory?: string;
  /** Deprecated: use the entity's `statuses`. Still accepted. */
  @ApiPropertyOptional({
    deprecated: true,
    description: "Deprecated: use the entity's statuses",
  })
  @IsOptional()
  @IsString()
  status?: string;
  @IsOptional() @IsString() parentOrgId?: string;
  @IsOptional() @IsObject() customFields?: Record<string, unknown>;
}

class ItemFieldsDto {
  @IsOptional() @IsString() itemTypeId?: string;
  @IsOptional() @IsObject() fields?: Record<string, unknown>;
}

export class CreateEntityDto implements CreateEntityRequest {
  @ApiProperty({ enum: ENTITY_TYPES, example: "CHARACTER" })
  @IsEnum(ENTITY_TYPES)
  type!: "CHARACTER" | "LOCATION" | "ORGANIZATION" | "ITEM";

  @ApiProperty({ example: "Gandalf" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @IsReferenceSafeName()
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(SUMMARY_MAX)
  summary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  backstory?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  secrets?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  notes?: string;

  @SecretSections()
  sections?: SecretSectionDto[];

  @RecordKnowledge()
  knowledge?: RecordKnowledgeDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  imageUrl?: string;

  @ApiPropertyOptional({
    example: "flame",
    description:
      "Icon name from the web app's icon picker (lucide), shown when the record has no image.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  icon?: string;

  @ApiPropertyOptional({
    description:
      "One of the kinds the world defines for the type (characters, locations, organizations). Fields of that kind apply to the entity.",
    example: "Droid",
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  kind?: string;

  @ApiPropertyOptional({ example: ["wizard", "fellowship"] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({
    type: [EntityNameDto],
    description: "Other names in order",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_NAMES)
  @ValidateNested({ each: true })
  @Type(() => EntityNameDto)
  names?: EntityNameDto[];

  @ApiPropertyOptional({
    type: [EntityStatusDto],
    description: "Status changes, each at a timeline event",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_STATUSES)
  @ValidateNested({ each: true })
  @Type(() => EntityStatusDto)
  statuses?: EntityStatusDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateNested()
  @Type(() => CharacterFieldsDto)
  character?: CharacterFieldsDto;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocationFieldsDto)
  location?: LocationFieldsDto;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateNested()
  @Type(() => OrganizationFieldsDto)
  organization?: OrganizationFieldsDto;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateNested()
  @Type(() => ItemFieldsDto)
  item?: ItemFieldsDto;

  @ApiPropertyOptional({
    description: "Hidden from players and the public wiki",
  })
  @IsOptional()
  @IsBoolean()
  @KeepAsSent()
  secret?: boolean;
}
