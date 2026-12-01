import { IsIn, IsNumber } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type { EraShiftUnit } from "../era-calendar";

const UNITS: EraShiftUnit[] = ["year", "month", "day", "value"];

export class ShiftEraDto {
  @ApiProperty({
    example: 3,
    description:
      "How far to move the era and its events; negative moves earlier. A whole number for calendar units.",
  })
  @IsNumber()
  amount!: number;

  @ApiProperty({
    enum: UNITS,
    description:
      'Calendar unit in standard-calendar worlds ("year", "month", or "day"); "value" in custom-calendar worlds.',
  })
  @IsIn(UNITS)
  unit!: EraShiftUnit;
}
