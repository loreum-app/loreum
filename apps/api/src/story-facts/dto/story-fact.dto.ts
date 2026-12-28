import { applyDecorators } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateBy,
  ValidateIf,
} from "class-validator";
import { CONDITION_OPERATORS, FACT_LIMITS } from "@loreum/references";
import type {
  CreateStoryFactRequest,
  MergeStoryFactRequest,
  StoryConditionInput,
  StoryConditionOperator,
  StoryFactType,
  StoryFactValue,
  StoryOutcomeInput,
  StoryOutcomeOperator,
  UpdateStoryFactRequest,
} from "@loreum/types";
import { StoryFactType as StoryFactTypes } from "../../../generated/prisma/client";
import { KeepAsSent } from "../../common/validation/keep-as-sent";

/** The most characters of a description. */
export const STORY_FACT_DESCRIPTION_MAX = 2000;

/**
 * Accepts true or false, a number, or a text. Whether it suits the fact's
 * type is checked once the fact is known.
 */
const IsFactValue = () =>
  applyDecorators(
    KeepAsSent(),
    ValidateBy({
      name: "isFactValue",
      validator: {
        validate: (value: unknown) =>
          ["boolean", "number", "string"].includes(typeof value),
        defaultMessage: ({ property } = {} as never) =>
          `${property} must be true or false, a number, or a text`,
      },
    }),
  );

const VALUE_TYPES = [
  { type: "boolean" },
  { type: "number" },
  { type: "string" },
];

const isSent = (_: unknown, value: unknown) => value !== undefined;

export class CreateStoryFactDto implements CreateStoryFactRequest {
  @ApiProperty({
    example: "The player has the vault key",
    description: "Unique in the world, ignoring case",
  })
  @IsString()
  @MinLength(1)
  @MaxLength(FACT_LIMITS.name)
  name!: string;

  @ApiPropertyOptional({
    enum: StoryFactTypes,
    default: "BOOLEAN",
    description: "BOOLEAN is a yes/no fact. A fact keeps its type",
  })
  @ValidateIf(isSent)
  @IsIn(Object.values(StoryFactTypes))
  type?: StoryFactType;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: STORY_FACT_DESCRIPTION_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(STORY_FACT_DESCRIPTION_MAX)
  description?: string | null;

  @ApiPropertyOptional({
    oneOf: VALUE_TYPES,
    description:
      "The value when the story starts: false, 0, or no text when left out",
  })
  @ValidateIf(isSent)
  @IsFactValue()
  startValue?: StoryFactValue;
}

export class UpdateStoryFactDto implements UpdateStoryFactRequest {
  @ApiPropertyOptional({
    description: "Changes the name everywhere the fact is used",
  })
  @ValidateIf(isSent)
  @IsString()
  @MinLength(1)
  @MaxLength(FACT_LIMITS.name)
  name?: string;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: STORY_FACT_DESCRIPTION_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(STORY_FACT_DESCRIPTION_MAX)
  description?: string | null;

  @ApiPropertyOptional({ oneOf: VALUE_TYPES })
  @ValidateIf(isSent)
  @IsFactValue()
  startValue?: StoryFactValue;
}

export class MergeStoryFactDto implements MergeStoryFactRequest {
  @ApiProperty({
    description:
      "Id of the fact that is kept, of the same type. It takes over every use of the other",
  })
  @IsString()
  @MinLength(1)
  intoFactId!: string;
}

export class StoryConditionInputDto implements StoryConditionInput {
  @ApiProperty({ description: "Id of a story fact" })
  @IsString()
  factId!: string;

  @ApiProperty({
    enum: CONDITION_OPERATORS.NUMBER,
    description:
      "EQUALS for a yes/no fact, EQUALS or NOT_EQUALS for a text, any of these for a number",
  })
  @IsIn(CONDITION_OPERATORS.NUMBER)
  operator!: StoryConditionOperator;

  @ApiProperty({ oneOf: VALUE_TYPES })
  @IsFactValue()
  value!: StoryFactValue;
}

export class StoryOutcomeInputDto implements StoryOutcomeInput {
  @ApiProperty({ description: "Id of a story fact" })
  @IsString()
  factId!: string;

  @ApiProperty({
    enum: ["SET", "ADD", "SUBTRACT"],
    description: "ADD and SUBTRACT are for a number",
  })
  @IsIn(["SET", "ADD", "SUBTRACT"])
  operator!: StoryOutcomeOperator;

  @ApiProperty({ oneOf: VALUE_TYPES })
  @IsFactValue()
  value!: StoryFactValue;
}
