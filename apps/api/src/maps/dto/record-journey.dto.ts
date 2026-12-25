import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { MAX_ROUTE_WAYPOINTS } from "@loreum/references";
import type { RecordJourneyRequest } from "@loreum/types";
import { IsReferenceSafeName } from "../../references/name-rules";
import { MAX_WRITTEN_DATE } from "../../timeline/requested-date";
import { MapPointDto } from "./map-route.dto";

/** The most travelers one journey can have. */
export const MAX_JOURNEY_TRAVELERS = 100;

export class JourneyNewPlaceDto {
  @ApiProperty({ example: "Camp by the ford" })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @IsReferenceSafeName()
  name!: string;

  @ApiProperty({ description: "Fraction of the image's width" })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1)
  x!: number;

  @ApiProperty({ description: "Fraction of the image's height" })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1)
  y!: number;

  @ApiProperty({ description: "Make the new place a waypoint" })
  @IsBoolean()
  waypoint!: boolean;
}

/**
 * Where a journey arrives. Exactly one of `slug` and `newPlace`; `pin`
 * only with `slug`, for a location that has no pin on the map yet.
 */
export class JourneyDestinationDto {
  @ApiPropertyOptional({ description: "Slug of an existing location" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  slug?: string;

  @ApiPropertyOptional({
    type: MapPointDto,
    description: "Where to pin an existing location that has no pin here",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => MapPointDto)
  pin?: MapPointDto;

  @ApiPropertyOptional({ type: JourneyNewPlaceDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => JourneyNewPlaceDto)
  newPlace?: JourneyNewPlaceDto;
}

/** An event for the journey's arrival, created with the journey. */
export class JourneyArrivalEventDto {
  @ApiPropertyOptional({
    example: "Arrival at Hollowdeep",
    description: 'Defaults to "Arrival at <place>"',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @IsReferenceSafeName()
  name?: string;
}

export class RecordJourneyDto implements Omit<RecordJourneyRequest, "to"> {
  @ApiProperty({ example: ["john", "chris", "tammy"] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_JOURNEY_TRAVELERS)
  @IsString({ each: true })
  travelerSlugs!: string[];

  @ApiProperty({ description: "Slug of the pinned location it leaves from" })
  @IsString()
  @MinLength(1)
  fromSlug!: string;

  @ApiProperty({ type: JourneyDestinationDto })
  @ValidateNested()
  @Type(() => JourneyDestinationDto)
  to!: JourneyDestinationDto;

  @ApiProperty({
    type: [MapPointDto],
    description: `The way between the two pins, from the from pin; at most ${MAX_ROUTE_WAYPOINTS}`,
  })
  @IsArray()
  @ArrayMaxSize(MAX_ROUTE_WAYPOINTS)
  @ValidateNested({ each: true })
  @Type(() => MapPointDto)
  waypoints!: MapPointDto[];

  @ApiPropertyOptional({ example: "Journey to the woods" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  @IsReferenceSafeName()
  name?: string;

  @ApiPropertyOptional({
    type: JourneyArrivalEventDto,
    description:
      "Also creates an event at the destination at the arrival date, with the travelers as participants, in the same history entry",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => JourneyArrivalEventDto)
  arrivalEvent?: JourneyArrivalEventDto;

  @ApiPropertyOptional({
    description:
      "When it leaves: an ISO date in a standard calendar, the date's label in a custom one. Needed unless dateWritten is sent.",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  date?: string;

  @ApiPropertyOptional({ description: "When it arrives (standard calendar)" })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ description: "When it leaves (custom calendar)" })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  dateValue?: number;

  @ApiPropertyOptional({
    nullable: true,
    example: "1182/m11/14",
    description:
      "When it leaves, as written: a year, a month, or a day of the world's calendar",
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  dateWritten?: string | null;

  @ApiPropertyOptional({ description: "When it arrives (custom calendar)" })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false })
  endDateValue?: number;

  @ApiPropertyOptional({
    nullable: true,
    example: "1182/m11/14",
    description: "When it arrives, as written",
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  endDateWritten?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Id of the map's layer for the route and the destination's new pin; the base layer when null or left out",
  })
  @IsOptional()
  @IsString()
  layerId?: string | null;
}
