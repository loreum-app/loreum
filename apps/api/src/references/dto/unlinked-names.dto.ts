import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { MAX_NAME_CANDIDATES } from "@loreum/types";
import type {
  DismissUnlinkedNameRequest,
  LinkUnlinkedNamesRequest,
  ShownUnlinkedPlaces,
  ReferenceTargetModel,
  UnlinkedRecordRef,
} from "@loreum/types";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from "class-validator";
import { TARGET_MODELS } from "../references.service";

/**
 * Records that one action changes, so that it and its undo hold the world's
 * locks for a few seconds at most.
 */
export const MAX_LINKED_RECORDS = 20;

class TargetRefDto implements UnlinkedRecordRef {
  @ApiProperty({ enum: TARGET_MODELS })
  @IsIn(TARGET_MODELS)
  model!: ReferenceTargetModel;

  @ApiProperty()
  @IsString()
  @MaxLength(64)
  id!: string;
}

class SourceRefDto {
  @ApiProperty({ example: "LoreArticle" })
  @IsString()
  @MaxLength(50)
  model!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(64)
  id!: string;
}

/** The list that the author has open; see GET .../unlinked/places. */
class ShownPlacesDto implements ShownUnlinkedPlaces {
  @ApiPropertyOptional({ type: TargetRefDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TargetRefDto)
  target?: TargetRefDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sharedName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  dismissed?: boolean;
}

class ShownPlacesOfRecordsDto extends ShownPlacesDto {
  @ApiProperty({ type: [SourceRefDto], maxItems: MAX_LINKED_RECORDS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINKED_RECORDS)
  @ValidateNested({ each: true })
  @Type(() => SourceRefDto)
  sources!: SourceRefDto[];
}

class ChosenPlaceDto {
  @ApiProperty({ description: "A place's id, from GET .../unlinked/places" })
  @IsString()
  @MaxLength(200)
  id!: string;

  @ApiProperty({ type: TargetRefDto, description: "The record it names" })
  @ValidateNested()
  @Type(() => TargetRefDto)
  target!: TargetRefDto;
}

class AllPlacesDto {
  @ApiPropertyOptional({ type: TargetRefDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TargetRefDto)
  target?: TargetRefDto;

  @ApiPropertyOptional({
    type: [SourceRefDto],
    maxItems: MAX_LINKED_RECORDS,
    description: "Only in these records' texts",
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINKED_RECORDS)
  @ValidateNested({ each: true })
  @Type(() => SourceRefDto)
  sources?: SourceRefDto[];

  @ApiPropertyOptional({
    description: "A name several records have, which means the target here",
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sharedName?: string;

  @ApiPropertyOptional({
    description:
      "Link one place in each text that has no link to the record yet",
  })
  @IsOptional()
  @IsBoolean()
  firstInEachText?: boolean;
}

export class LinkUnlinkedNamesDto implements LinkUnlinkedNamesRequest {
  @ApiPropertyOptional({
    type: [ChosenPlaceDto],
    maxItems: 100,
    description: `Places in the texts of at most ${MAX_LINKED_RECORDS} records`,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ChosenPlaceDto)
  places?: ChosenPlaceDto[];

  @ApiPropertyOptional({
    description:
      "Must be true to link a place that carries a warning about what readers can't see",
  })
  @IsOptional()
  @IsBoolean()
  warningsSeen?: boolean;

  @ApiPropertyOptional({ type: AllPlacesDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AllPlacesDto)
  all?: AllPlacesDto;

  @ApiPropertyOptional({
    type: ShownPlacesDto,
    description: "Answer with what the changed records now have of this list",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShownPlacesDto)
  shown?: ShownPlacesDto;
}

export class DismissUnlinkedNameDto implements DismissUnlinkedNameRequest {
  @ApiProperty({ type: [TargetRefDto], maxItems: MAX_NAME_CANDIDATES })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_NAME_CANDIDATES)
  @ValidateNested({ each: true })
  @Type(() => TargetRefDto)
  targets!: TargetRefDto[];

  @ApiPropertyOptional({ description: "A place's id" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  place?: string;

  @ApiPropertyOptional({ description: "A name to stop offering anywhere" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiProperty({ description: "False takes an earlier dismissal back" })
  @IsBoolean()
  dismissed!: boolean;

  @ApiPropertyOptional({
    type: ShownPlacesOfRecordsDto,
    description: "Answer with what these records now have of this list",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ShownPlacesOfRecordsDto)
  shown?: ShownPlacesOfRecordsDto;
}
