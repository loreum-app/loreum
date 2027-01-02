import {
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import type { UpdateMapRequest } from "@loreum/types";
import { ExpectedValues } from "../../audit/expected-values";
import { MAX_DISTANCE_UNIT_LENGTH } from "../maps.service";

export class UpdateMapDto implements UpdateMapRequest {
  @ExpectedValues()
  expected?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description:
      "Id of an image uploaded to this world. Pins keep their place on the image.",
  })
  @IsOptional()
  @IsString()
  imageId?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "Slug of the location the map shows; null clears it",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  locationSlug?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 1200,
    description:
      "The scale: the distance across the image's full width, in distanceUnit. Send with distanceUnit; both null clear the scale.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  distanceAcross?: number | null;

  @ApiPropertyOptional({ nullable: true, example: "miles" })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(MAX_DISTANCE_UNIT_LENGTH)
  distanceUnit?: string | null;
}
