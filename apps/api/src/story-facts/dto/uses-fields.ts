import { applyDecorators } from "@nestjs/common";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { QUEST_LIMITS } from "@loreum/types";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsString,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { StoryConditionInputDto, StoryOutcomeInputDto } from "./story-fact.dto";

// Present means set: null is refused, not read as "keep".
const isSent = (_: unknown, value: unknown) => value !== undefined;

/** The conditions of a path or a line. */
export const ConditionsField = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: [StoryConditionInputDto],
      description: `Replaces the whole list; at most ${QUEST_LIMITS.phrases}. All of them must hold`,
    }),
    ValidateIf(isSent),
    IsArray(),
    ArrayMaxSize(QUEST_LIMITS.phrases),
    ValidateNested({ each: true }),
    Type(() => StoryConditionInputDto),
  );

/** The outcomes of a card, a path, or a line. */
export const OutcomesField = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: [StoryOutcomeInputDto],
      description: `Replaces the whole list; at most ${QUEST_LIMITS.phrases}. They apply in order`,
    }),
    ValidateIf(isSent),
    IsArray(),
    ArrayMaxSize(QUEST_LIMITS.phrases),
    ValidateNested({ each: true }),
    Type(() => StoryOutcomeInputDto),
  );

/** Conditions or outcomes in words. */
export const WordsField = (list: "conditions" | "outcomes") =>
  applyDecorators(
    ApiPropertyOptional({
      type: [String],
      description: `The ${list} in words, such as ${
        list === "conditions"
          ? '"Has the vault key" or "Approval is at least 5"'
          : '"Has the vault key" or "Approval goes up by 5"'
      }. Send this or ${list}, not both. Words that name no fact make a new yes/no fact`,
    }),
    ValidateIf(isSent),
    IsArray(),
    IsString({ each: true }),
  );
