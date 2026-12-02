import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class ImageCropDto {
  @ApiProperty({
    description: "0 shows the left edge, 100 the right edge, 50 centers",
    minimum: 0,
    maximum: 100,
  })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  x!: number;

  @ApiProperty({
    description: "0 shows the top edge, 100 the bottom edge, 50 centers",
    minimum: 0,
    maximum: 100,
  })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(100)
  y!: number;
}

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

  @ApiPropertyOptional({
    description:
      "Which part of the image cropping frames (avatars, the gallery frame) keep in view, as CSS object-position percentages",
    type: ImageCropDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => ImageCropDto)
  crop?: ImageCropDto;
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
