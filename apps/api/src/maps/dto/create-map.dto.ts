import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { CreateMapRequest } from "@loreum/types";

export class CreateMapDto implements CreateMapRequest {
  @ApiProperty({ example: "The Galaxy" })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    description: "Id of an image uploaded to this world (POST images)",
  })
  @IsString()
  imageId!: string;

  @ApiPropertyOptional({
    example: "coruscant",
    description:
      "Slug of the location the map shows; its pins on other maps open this map",
  })
  @IsOptional()
  @IsString()
  locationSlug?: string;
}
