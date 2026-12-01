import {
  ArrayMaxSize,
  IsArray,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type {
  CreateLoreCategoryRequest,
  ReorderLoreCategoriesRequest,
  UpdateLoreCategoryRequest,
} from "@loreum/types";

export const CATEGORY_NAME_MAX = 100;

export class CreateLoreCategoryDto implements CreateLoreCategoryRequest {
  @ApiProperty({ example: "History" })
  @IsString()
  @MinLength(1)
  @MaxLength(CATEGORY_NAME_MAX)
  name!: string;
}

export class UpdateLoreCategoryDto implements UpdateLoreCategoryRequest {
  @ApiProperty({ example: "Histories" })
  @IsString()
  @MinLength(1)
  @MaxLength(CATEGORY_NAME_MAX)
  name!: string;
}

export class ReorderLoreCategoriesDto implements ReorderLoreCategoriesRequest {
  @ApiProperty({ description: "Every category id of the project, in order" })
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  categoryIds!: string[];
}
