import { IsString, MaxLength, MinLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type { LoreInfoboxField } from "@loreum/types";

/** Limits shared by the REST DTOs and the MCP schema. */
export const INFOBOX_LIMITS = { fields: 30, label: 60, value: 500 } as const;

export class LoreInfoboxFieldDto implements LoreInfoboxField {
  @ApiProperty({ example: "Founded" })
  @IsString()
  @MinLength(1)
  @MaxLength(INFOBOX_LIMITS.label)
  label!: string;

  @ApiProperty({ example: "Year 412 of the Throne" })
  @IsString()
  @MinLength(1)
  @MaxLength(INFOBOX_LIMITS.value)
  value!: string;
}
