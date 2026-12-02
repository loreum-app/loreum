import { ValidateIf } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type { UpdateBuiltInTypeAppearanceRequest } from "@loreum/types";
import { IsTypeColor } from "../../common/validation/type-color";

export class UpdateBuiltInTypeAppearanceDto implements UpdateBuiltInTypeAppearanceRequest {
  @ApiProperty({
    example: "#ef4444",
    nullable: true,
    type: String,
    description:
      "Hex color for the type's icon; null restores the default look",
  })
  // Required: null clears the color, a missing property is refused.
  @ValidateIf((dto: UpdateBuiltInTypeAppearanceDto) => dto.color !== null)
  @IsTypeColor()
  color!: string | null;
}
