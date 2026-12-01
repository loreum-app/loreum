import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class GalleryEntryChangeDto {
  @ApiPropertyOptional({
    description: 'Short tab label, e.g. "Clone Wars"; null or "" clears it',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  caption?: string | null;

  @ApiPropertyOptional({
    description:
      "true makes this the profile image shown in lists and avatars; false leaves the entity without one",
  })
  @IsOptional()
  @IsBoolean()
  isProfile?: boolean;
}

export class AddGalleryImageDto extends GalleryEntryChangeDto {
  @ApiProperty({ description: "Id of an image uploaded to this project" })
  @IsString()
  @MaxLength(64)
  imageId!: string;
}

export class ReorderGalleryDto {
  @ApiProperty({
    description: "Every image id in the gallery, once each, in the new order",
    type: [String],
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  imageIds!: string[];
}
