import {
  IsBoolean,
  IsString,
  IsOptional,
  IsArray,
  ValidateNested,
  MinLength,
  MaxLength,
  ArrayUnique,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { CreateItemTypeRequest } from "@loreum/types";
import { FieldDefinitionDto } from "../../entity-field-schemas/field-schema";
import { IsTypeColor } from "../../common/validation/type-color";
import {
  IsPrefixSafeTypeName,
  IsReferenceSafeName,
} from "../../references/name-rules";

export class CreateEntityTypeDto implements CreateItemTypeRequest {
  @ApiProperty({ example: "Weapon" })
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @IsReferenceSafeName()
  @IsPrefixSafeTypeName()
  name!: string;

  @ApiPropertyOptional({ example: "Weapons, armor, and other gear." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    example: "swords",
    description: "Icon name from the web app's icon picker (lucide)",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  icon?: string;

  @ApiPropertyOptional({ example: "#3b82f6" })
  @IsOptional()
  @IsTypeColor()
  color?: string;

  @ApiPropertyOptional({ type: [FieldDefinitionDto] })
  @IsOptional()
  @IsArray()
  @ArrayUnique((field: FieldDefinitionDto) => field.key, {
    message: "fieldSchema keys must be unique",
  })
  @ValidateNested({ each: true })
  @Type(() => FieldDefinitionDto)
  fieldSchema?: FieldDefinitionDto[];

  @ApiPropertyOptional({
    description:
      "Whether the public wiki shows the type's sheet fields and calculated values. While off, the wiki shows its summary fields only.",
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  showSheetOnWiki?: boolean;

  @ApiPropertyOptional({
    description:
      "Whether the type's records are characters, such as droids: they can speak in conversations, give quests, and appear on a quest's cards. Off by default.",
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  actsAsCharacter?: boolean;
}
