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
import { Transform, Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  QUEST_LIMITS,
  type QuestFlowChange,
  type QuestNodeInput,
  type QuestNodeKind,
  type QuestOutcomeInput,
  type QuestPathInput,
  type QuestPoint,
} from "@loreum/types";
import { QuestNodeKind as QuestNodeKinds } from "../../../generated/prisma/client";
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

const CLIENT_ID_NOTE =
  "An id of 20 to 32 lower-case letters and digits, which you make up for a new row";

export class QuestNodeInputDto implements QuestNodeInput {
  @ApiProperty({ description: CLIENT_ID_NOTE })
  @IsString()
  id!: string;

  @ApiPropertyOptional({
    enum: QuestNodeKinds,
    description: "Required for a new card; an existing card keeps its kind",
  })
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(Object.values(QuestNodeKinds))
  kind?: QuestNodeKind;

  @ApiPropertyOptional({
    description:
      "Ignored for a CONVERSATION card, which shows its conversation's name",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(QUEST_FIELD_LIMITS.name)
  title?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: PROSE_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  description?: string | null;

  @ApiPropertyOptional({
    description: "The card's left edge on the flowchart, in pixels",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(-QUEST_POSITION_LIMIT)
  @Max(QUEST_POSITION_LIMIT)
  x?: number;

  @ApiPropertyOptional({
    description: "The card's top edge on the flowchart, in pixels",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(-QUEST_POSITION_LIMIT)
  @Max(QUEST_POSITION_LIMIT)
  y?: number;

  @ApiPropertyOptional({ nullable: true, description: "Id of a location" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  locationId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: "Id of a timeline event",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  timelineEventId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: "Id of a conversation; CONVERSATION cards need one",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  conversationId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: "Ids of characters; replaces the whole list",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  characterIds?: string[];

  @OutcomesField()
  outcomes?: StoryOutcomeInputDto[];

  @WordsField("outcomes")
  makesTrue?: string[];
}

export class QuestPointDto implements QuestPoint {
  @ApiProperty()
  @IsInt()
  @Min(-QUEST_POSITION_LIMIT)
  @Max(QUEST_POSITION_LIMIT)
  x!: number;

  @ApiProperty()
  @IsInt()
  @Min(-QUEST_POSITION_LIMIT)
  @Max(QUEST_POSITION_LIMIT)
  y!: number;
}

export class QuestPathInputDto implements QuestPathInput {
  @ApiProperty({ description: CLIENT_ID_NOTE })
  @IsString()
  id!: string;

  @ApiPropertyOptional({
    description:
      "Id of the card the path leaves; required for a new path and fixed after",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  fromNodeId?: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "Id of the card it leads to; null while it leads nowhere",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  toNodeId?: string | null;

  @ApiPropertyOptional({
    description: "An option's text; only paths from a CHOICE have one",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MaxLength(QUEST_FIELD_LIMITS.name)
  label?: string;

  @ConditionsField()
  conditions?: StoryConditionInputDto[];

  @WordsField("conditions")
  onlyIf?: string[];

  @OutcomesField()
  outcomes?: StoryOutcomeInputDto[];

  @WordsField("outcomes")
  makesTrue?: string[];

  @ApiPropertyOptional({
    description: "Its place among the card's options; last when left out",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(-QUEST_POSITION_LIMIT)
  @Max(QUEST_POSITION_LIMIT)
  sortOrder?: number;

  @ApiPropertyOptional({
    type: [QuestPointDto],
    description:
      "Points its line on the flowchart passes through, in order; replaces the whole list",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(QUEST_LIMITS.points)
  @ValidateNested({ each: true })
  @Type(() => QuestPointDto)
  points?: QuestPointDto[];

  @ApiPropertyOptional({
    nullable: true,
    description:
      "Id of the ENDING line a path from a CONVERSATION card continues; without one, the path is for a conversation that ends any other way",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  endingLineId?: string | null;
}

export class QuestOutcomeInputDto implements QuestOutcomeInput {
  @ApiProperty({ description: "A new id for the ENDING line" })
  @IsString()
  id!: string;

  @ApiProperty({ description: "Id of a CONVERSATION card of the quest" })
  @IsString()
  nodeId!: string;

  @ApiProperty({ maxLength: QUEST_FIELD_LIMITS.name })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(QUEST_FIELD_LIMITS.name)
  name!: string;

  @ApiProperty({ description: "A new id for the REPLY that leads to it" })
  @IsString()
  replyId!: string;

  @ApiProperty({
    description:
      "A new id for the first line, used only when the conversation is empty",
  })
  @IsString()
  firstLineId!: string;
}

export class QuestFlowChangeDto implements QuestFlowChange {
  @ApiPropertyOptional({
    type: [QuestOutcomeInputDto],
    description:
      "Endings to add to the conversations of cards. Refused when a conversation has lines whose order the author has to decide.",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(QUEST_LIMITS.lines)
  @ValidateNested({ each: true })
  @Type(() => QuestOutcomeInputDto)
  newOutcomes?: QuestOutcomeInputDto[];

  @ApiPropertyOptional({ type: [QuestNodeInputDto] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(QUEST_LIMITS.nodes)
  @ValidateNested({ each: true })
  @Type(() => QuestNodeInputDto)
  nodes?: QuestNodeInputDto[];

  @ApiPropertyOptional({ type: [QuestPathInputDto] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(QUEST_LIMITS.paths)
  @ValidateNested({ each: true })
  @Type(() => QuestPathInputDto)
  paths?: QuestPathInputDto[];

  @ApiPropertyOptional({
    type: [String],
    description:
      "Cards to delete, with the paths that leave them; paths that led to them lead nowhere",
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(QUEST_LIMITS.nodes)
  @IsString({ each: true })
  deleteNodeIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(QUEST_LIMITS.paths)
  @IsString({ each: true })
  deletePathIds?: string[];
}
