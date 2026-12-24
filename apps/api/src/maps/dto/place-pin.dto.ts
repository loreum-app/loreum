import { IsNumber, IsOptional, IsString, Max, Min } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { PlacePinRequest } from "@loreum/types";

export class PlacePinDto implements PlacePinRequest {
  @ApiProperty({
    example: 0.42,
    description: "From the image's left edge, as a fraction of its width",
  })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1)
  x!: number;

  @ApiProperty({
    example: 0.6,
    description: "From the image's top edge, as a fraction of its height",
  })
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0)
  @Max(1)
  y!: number;

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Id of the map's layer to put the pin on; null for the base layer. Left out, a new pin goes on the base layer and an existing one keeps its layer.",
  })
  @IsOptional()
  @IsString()
  layerId?: string | null;
}
