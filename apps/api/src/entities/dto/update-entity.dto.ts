import {
  IsBoolean,
  ArrayMaxSize,
  IsString,
  IsOptional,
  IsArray,
  IsIn,
  IsObject,
  ValidateIf,
  ValidateNested,
  MinLength,
  MaxLength,
} from "class-validator";
import { Type } from "class-transformer";
import { EntityNameDto, EntityNamesPatchDto } from "./entity-name.dto";
import { MAX_ENTITY_NAMES } from "../entity-names";
import { EntityStatusDto, EntityStatusesPatchDto } from "./entity-status.dto";
import { MAX_ENTITY_STATUSES } from "../entity-statuses";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { ExpectedValues } from "../../audit/expected-values";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import {
  SecretSectionDto,
  SecretSections,
} from "../../sections/dto/secret-section.dto";
import type { RelabelInput, UpdateEntityRequest } from "@loreum/types";
import {
  RecordKnowledge,
  RecordKnowledgeDto,
} from "../../knowledge/dto/knowledge.dto";
import { PROSE_MAX } from "../../common/prose-limits";
import { SUMMARY_MAX } from "../../common/text-limits";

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
  @IsOptional() @IsString() voiceNotes?: string;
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
  /** null clears the custom type, leaving the item untyped. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  itemTypeId?: string | null;
  @IsOptional() @IsObject() fields?: Record<string, unknown>;
}

/** The most relabels one gender change may carry. */
const MAX_RELABELS = 100;

class RelabelDto implements RelabelInput {
  @IsString() relationshipId!: string;
  @IsIn(["source", "target"]) side!: "source" | "target";
  /** The label text the author saw. */
  @IsString() from!: string;
  /** Trimmed; must be 1 to 100 characters (checked when saved). */
  @IsString() to!: string;
}

export class UpdateEntityDto implements UpdateEntityRequest {
  @ExpectedValues()
  expected?: Record<string, unknown>;

  @ApiPropertyOptional({ example: "Gandalf the White" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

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

  @ApiPropertyOptional({
    type: "object",
    additionalProperties: { type: "string" },
    description:
      'Players only: the text the API returned for each of summary, description, backstory, and secrets that this request sends, with "" for an empty one. When the player would read another text now, nothing is saved and the response is 409.',
    example: { description: "A sailor." },
  })
  @IsOptional()
  @IsObject()
  shownTexts?: Record<string, string>;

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
      "Icon name from the web app's icon picker (lucide), shown when the record has no image. Null shows the type's icon.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  icon?: string | null;

  @ApiPropertyOptional({
    description:
      "One of the kinds the world defines for the type (characters, locations, organizations), or null to clear. Fields of that kind apply to the entity.",
    example: "Droid",
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  kind?: string | null;

  @ApiPropertyOptional({ example: ["wizard", "fellowship"] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({
    type: [EntityNameDto],
    description: "Replaces the other names, in this order; [] removes them all",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_NAMES)
  @ValidateNested({ each: true })
  @Type(() => EntityNameDto)
  names?: EntityNameDto[];

  @ApiPropertyOptional({
    type: [EntityStatusDto],
    description: "Replaces the status changes; [] removes them all",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ENTITY_STATUSES)
  @ValidateNested({ each: true })
  @Type(() => EntityStatusDto)
  statuses?: EntityStatusDto[];

  @ApiPropertyOptional({
    type: EntityNamesPatchDto,
    description:
      "Adds, changes, or removes individual names and leaves the rest; not allowed together with names",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNamesPatchDto)
  namesPatch?: EntityNamesPatchDto;

  @ApiPropertyOptional({
    type: EntityStatusesPatchDto,
    description:
      "Adds, changes, or removes individual status changes and leaves the rest; not allowed together with statuses",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityStatusesPatchDto)
  statusesPatch?: EntityStatusesPatchDto;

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
    type: [RelabelDto],
    description:
      "Relationship labels to change together with a change of the character's gender, in one history entry",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RELABELS)
  @ValidateNested({ each: true })
  @Type(() => RelabelDto)
  relabels?: RelabelDto[] | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      "The character's stored gender the relabels were built from. When sent with relabels and the stored gender differs, nothing is saved and the response is 409. Ignored without relabels.",
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(60)
  relabelsFromGender?: string | null;

  @ApiPropertyOptional({
    description: "Hidden from players and the public wiki",
  })
  @IsOptional()
  @IsBoolean()
  @KeepAsSent()
  secret?: boolean;
}
