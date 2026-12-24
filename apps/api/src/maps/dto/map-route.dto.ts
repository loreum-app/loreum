import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { MAX_ROUTE_WAYPOINTS } from "@loreum/references";
import type {
  CreateMapRouteRequest,
  MapPoint,
  UpdateMapRouteRequest,
} from "@loreum/types";
import { MAX_ROUTE_NAME_LENGTH } from "../maps.service";

export class MapPointDto implements MapPoint {
  @ApiProperty({ example: 0.42, description: "Fraction of the image's width" })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1)
  x!: number;

  @ApiProperty({ example: 0.6, description: "Fraction of the image's height" })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1)
  y!: number;
}

export class CreateMapRouteDto implements CreateMapRouteRequest {
  @ApiProperty({ description: "Slug of the location pinned at one end" })
  @IsString()
  @MinLength(1)
  fromSlug!: string;

  @ApiProperty({ description: "Slug of the location pinned at the other end" })
  @IsString()
  @MinLength(1)
  toSlug!: string;

  @ApiProperty({
    type: [MapPointDto],
    description: `The points between the two pins, in order from the fromSlug pin; at most ${MAX_ROUTE_WAYPOINTS}`,
  })
  @IsArray()
  @ArrayMaxSize(MAX_ROUTE_WAYPOINTS)
  @ValidateNested({ each: true })
  @Type(() => MapPointDto)
  waypoints!: MapPointDto[];

  @ApiPropertyOptional({ nullable: true, example: "The Ember Road" })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(MAX_ROUTE_NAME_LENGTH)
  name?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Id of the map's layer to draw the route on; the base layer when null or left out",
  })
  @IsOptional()
  @IsString()
  layerId?: string | null;
}

export class UpdateMapRouteDto implements UpdateMapRouteRequest {
  @ApiPropertyOptional({
    type: [MapPointDto],
    description: `The points between the two pins, in order from the route's fromEntityId pin; at most ${MAX_ROUTE_WAYPOINTS}`,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ROUTE_WAYPOINTS)
  @ValidateNested({ each: true })
  @Type(() => MapPointDto)
  waypoints?: MapPointDto[];

  @ApiPropertyOptional({
    nullable: true,
    description: "The route's name; null or empty clears it",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(MAX_ROUTE_NAME_LENGTH)
  name?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Id of the map's layer to move the route to; null for the base layer",
  })
  @IsOptional()
  @IsString()
  layerId?: string | null;
}
