import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  READY_MADE_TYPES,
  type AddReadyMadeTypesRequest,
  type ReadyMadeType,
} from "@loreum/types";
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
} from "class-validator";

export class AddReadyMadeTypesDto implements AddReadyMadeTypesRequest {
  @ApiProperty({
    enum: READY_MADE_TYPES,
    isArray: true,
    description:
      "The types to add. One that the world has already is left as it is.",
  })
  @IsArray()
  @ArrayUnique()
  @IsIn(READY_MADE_TYPES, { each: true })
  types!: ReadyMadeType[];

  @ApiPropertyOptional({
    description:
      "Turns the species written on characters into records and links them, for up to 500 characters at a time. The world needs the species type, or gets it with this request.",
  })
  @IsOptional()
  @IsBoolean()
  linkSpecies?: boolean;
}
