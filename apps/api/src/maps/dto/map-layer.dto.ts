import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  MAX_MAP_LAYER_NAME_LENGTH,
  MAX_MAP_LAYERS,
  type CreateMapLayerRequest,
  type ReorderMapLayersRequest,
  type UpdateMapLayerRequest,
} from "@loreum/types";

/** A field that may be left out but not sent as null, unlike IsOptional. */
export const MayBeLeftOut = () =>
  ValidateIf((_, value: unknown) => value !== undefined);

export class CreateMapLayerDto implements CreateMapLayerRequest {
  @ApiProperty({
    example: "Trade routes",
    description: "Unique on the map, ignoring case",
  })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_MAP_LAYER_NAME_LENGTH)
  name!: string;

  @ApiPropertyOptional({
    default: true,
    description: "Whether the layer is shown when a reader first opens the map",
  })
  @MayBeLeftOut()
  @IsBoolean()
  shownAtFirst?: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      "Leaves the layer and everything on it out for players and the public wiki",
  })
  @MayBeLeftOut()
  @IsBoolean()
  secret?: boolean;
}

export class UpdateMapLayerDto implements UpdateMapLayerRequest {
  @ApiPropertyOptional({ description: "Unique on the map, ignoring case" })
  @MayBeLeftOut()
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_MAP_LAYER_NAME_LENGTH)
  name?: string;

  @ApiPropertyOptional({
    description: "Whether the layer is shown when a reader first opens the map",
  })
  @MayBeLeftOut()
  @IsBoolean()
  shownAtFirst?: boolean;

  @ApiPropertyOptional({
    description:
      "Leaves the layer and everything on it out for players and the public wiki",
  })
  @MayBeLeftOut()
  @IsBoolean()
  secret?: boolean;
}

export class ReorderMapLayersDto implements ReorderMapLayersRequest {
  @ApiProperty({
    type: [String],
    description: "The ids of all the map's layers, in their new order",
  })
  @IsArray()
  @ArrayMaxSize(MAX_MAP_LAYERS)
  @IsString({ each: true })
  layerIds!: string[];
}
