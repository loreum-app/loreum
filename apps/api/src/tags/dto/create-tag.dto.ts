import { IsString, IsOptional, MinLength, MaxLength } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsTypeColor } from "../../common/validation/type-color";

export class CreateTagDto {
  @ApiProperty({ example: "fellowship" })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  name!: string;

  @ApiPropertyOptional({ example: "#3b82f6" })
  @IsOptional()
  @IsTypeColor()
  color?: string;
}
