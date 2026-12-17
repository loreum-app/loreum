import { IsNumber, Max, Min } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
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
}
