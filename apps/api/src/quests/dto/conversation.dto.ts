import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  QUEST_LIMITS,
  type CheckOutcome,
  type ConversationLineChange,
  type ConversationLineInput,
  type ConversationLineKind,
  type CreateConversationRequest,
  type UpdateConversationRequest,
} from "@loreum/types";
import {
  CheckOutcome as CheckOutcomes,
  ConversationLineKind as LineKinds,
} from "../../../generated/prisma/client";
import { PROSE_MAX } from "../../common/prose-limits";
import type {
  StoryConditionInputDto,
  StoryOutcomeInputDto,
} from "../../story-facts/dto/story-fact.dto";
import {
  ConditionsField,
  OutcomesField,
  WordsField,
} from "../../story-facts/dto/uses-fields";
import { QUEST_FIELD_LIMITS, QUEST_POSITION_LIMIT } from "../field-limits";

export class CreateConversationDto implements CreateConversationRequest {
  @ApiProperty({ example: "Meeting the keeper" })
  @IsString()
  @MinLength(1)
  @MaxLength(QUEST_FIELD_LIMITS.name)
  name!: string;

  @ApiPropertyOptional({ nullable: true, maxLength: PROSE_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  notes?: string | null;
}

export class UpdateConversationDto implements UpdateConversationRequest {
  @ApiPropertyOptional()
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(QUEST_FIELD_LIMITS.name)
  name?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: PROSE_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  notes?: string | null;
}

export class ConversationLineInputDto implements ConversationLineInput {
  @ApiProperty({
    description:
      "An id of 20 to 32 lower-case letters and digits, which you make up for a new line",
  })
  @IsString()
  id!: string;

  @ApiPropertyOptional({
    enum: LineKinds,
    description: "Required for a new line; an existing line keeps its kind",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(Object.values(LineKinds))
  kind?: ConversationLineKind;

  @ApiPropertyOptional({
    nullable: true,
    description: "Id of the line it follows; null for a first line",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  parentId?: string | null;

  @ApiPropertyOptional({
    description:
      "Its place among the lines that follow the same line; last when left out of a new or moved line",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(-QUEST_POSITION_LIMIT)
  @Max(QUEST_POSITION_LIMIT)
  sortOrder?: number;

  @ApiPropertyOptional({
    maxLength: PROSE_MAX,
    description:
      "What is said, the name of an ENDING or a SECTION, or what a CHECK tests; a JUMP has none",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(PROSE_MAX)
  text?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "Id of the character who says a LINE; null for a narrator",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  speakerId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: "lowering his voice" })
  @IsOptional()
  @IsString()
  @MaxLength(QUEST_FIELD_LIMITS.direction)
  direction?: string | null;

  @ConditionsField()
  conditions?: StoryConditionInputDto[];

  @OutcomesField()
  outcomes?: StoryOutcomeInputDto[];

  @WordsField("conditions")
  onlyIf?: string[];

  @WordsField("outcomes")
  makesTrue?: string[];

  @ApiPropertyOptional({
    nullable: true,
    description: "Id of the LINE or SECTION a JUMP continues at",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  goesToId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: "13",
    description: "What a CHECK has to reach",
  })
  @IsOptional()
  @IsString()
  @MaxLength(QUEST_FIELD_LIMITS.difficulty)
  difficulty?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    enum: CheckOutcomes,
    description:
      "For a line that follows a CHECK: whether it follows a pass or a fail",
  })
  @IsOptional()
  @IsIn(Object.values(CheckOutcomes))
  outcome?: CheckOutcome | null;
}

export class ConversationLineChangeDto implements ConversationLineChange {
  @ApiPropertyOptional({ type: [ConversationLineInputDto] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(QUEST_LIMITS.lines)
  @ValidateNested({ each: true })
  @Type(() => ConversationLineInputDto)
  lines?: ConversationLineInputDto[];

  @ApiPropertyOptional({
    type: [String],
    description:
      "Lines to delete, with everything under them and every jump to them",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(QUEST_LIMITS.lines)
  @IsString({ each: true })
  deleteLineIds?: string[];
}
