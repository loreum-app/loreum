import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  MAP_REGION_COLORS,
  MAX_MAP_REGION_NAME_LENGTH,
  MAX_MAP_REGIONS,
  MAX_REGION_POINTS,
  MAX_REGION_SHAPES,
  MIN_REGION_POINTS,
  type MapRegionColor,
  type MapRegionInput,
  type MapRegionShapeInput,
  type SaveMapRegionsRequest,
} from "@loreum/types";
import { EntityNameBoundDto } from "../../entities/dto/entity-name.dto";
import { MayBeLeftOut } from "./map-layer.dto";
import { MapPointDto } from "./map-route.dto";

export class MapRegionShapeDto implements MapRegionShapeInput {
  @ApiPropertyOptional({
    description: "Id of a shape the region has, to keep or change",
  })
  @MayBeLeftOut()
  @IsString()
  id?: string;

  @ApiPropertyOptional({
    type: [MapPointDto],
    description: `The corners in order, ${MIN_REGION_POINTS} to ${MAX_REGION_POINTS}; the last joins the first. Empty for a region that is off the map from the shape's start on. Required for a new shape; left out, a stored one keeps its corners`,
  })
  @MayBeLeftOut()
  @IsArray()
  @ArrayMaxSize(MAX_REGION_POINTS)
  @ValidateNested({ each: true })
  @Type(() => MapPointDto)
  points?: MapPointDto[];

  @ApiPropertyOptional({
    type: EntityNameBoundDto,
    nullable: true,
    description:
      "An event or a date; null for the start of the timeline. Left out, a stored shape keeps its start",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => EntityNameBoundDto)
  start?: EntityNameBoundDto | null;
}

export class MapRegionDto implements MapRegionInput {
  @ApiPropertyOptional({
    description:
      "Id of a region to change; without it, a new region is drawn, which needs name, color, and shapes",
  })
  @MayBeLeftOut()
  @IsString()
  id?: string;

  @ApiPropertyOptional({ example: "The Northern Marches" })
  @MayBeLeftOut()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_MAP_REGION_NAME_LENGTH)
  name?: string;

  @ApiPropertyOptional({ enum: MAP_REGION_COLORS })
  @MayBeLeftOut()
  @IsIn(MAP_REGION_COLORS)
  color?: MapRegionColor;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Id of the map's layer to put the region on; null for the base layer",
  })
  @IsOptional()
  @IsString()
  layerId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: "northern-marches",
    description:
      "Slug of the location or organization the region belongs to; null clears it",
  })
  @IsOptional()
  @IsString()
  entitySlug?: string | null;

  @ApiPropertyOptional({
    type: [MapRegionShapeDto],
    description:
      "All the region's shapes over the story; a stored one that is left out is removed",
  })
  @MayBeLeftOut()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_REGION_SHAPES)
  @ValidateNested({ each: true })
  @Type(() => MapRegionShapeDto)
  shapes?: MapRegionShapeDto[];

  @ApiPropertyOptional({
    description:
      "The region's shapesVersion as loaded; the save answers 409 when its shapes have changed since",
  })
  @MayBeLeftOut()
  @IsString()
  @MaxLength(64)
  shapesVersion?: string;
}

export class SaveMapRegionsDto implements SaveMapRegionsRequest {
  @ApiProperty({ type: [MapRegionDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_MAP_REGIONS)
  @ValidateNested({ each: true })
  @Type(() => MapRegionDto)
  regions!: MapRegionDto[];
}
