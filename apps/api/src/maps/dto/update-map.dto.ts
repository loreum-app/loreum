import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import type { UpdateMapRequest } from "@loreum/types";

export class UpdateMapDto implements UpdateMapRequest {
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
}
