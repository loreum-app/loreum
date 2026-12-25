import { applyDecorators } from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import {
  KNOWLEDGE_NOTE_MAX,
  type KnowledgeAudience,
  type KnowledgeChange,
  type KnowledgeGrantInput,
  type KnowledgeRecipient,
  type RecordKnowledgeChange,
} from "@loreum/types";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import { MAX_WRITTEN_DATE } from "../../timeline/requested-date";
import { MAX_GRANTS } from "../knowledge-writes";

export const KNOWLEDGE_AUDIENCES = [
  "CHARACTER",
  "MEMBER",
  "ALL_PLAYERS",
] as const satisfies readonly KnowledgeAudience[];

class NamedDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  id!: string;
}

class KnowledgeFromDto {
  @ApiProperty({ required: false, nullable: true, type: String })
  @IsOptional()
  @IsString()
  eventId?: string | null;

  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description:
      "ISO YYYY-MM-DD in a standard calendar, the position as text in a custom one",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  date?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: "2040-03",
    description:
      'A date less exact than a day, or one in the world\'s own months, as written: "2040-03", "Frostfall 1182", or "1182". Decides over the other date fields.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_WRITTEN_DATE)
  dateWritten?: string | null;
}

class KnowledgeRecipientDto implements KnowledgeRecipient {
  @ApiProperty({ enum: KNOWLEDGE_AUDIENCES })
  @IsIn(KNOWLEDGE_AUDIENCES)
  audience!: KnowledgeAudience;

  @ApiProperty({ required: false, nullable: true, type: NamedDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => NamedDto)
  character?: NamedDto | null;

  @ApiProperty({ required: false, nullable: true, type: NamedDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => NamedDto)
  member?: NamedDto | null;
}

class KnowledgeGrantDto
  extends KnowledgeRecipientDto
  implements KnowledgeGrantInput
{
  @ApiProperty({
    required: false,
    nullable: true,
    type: KnowledgeFromDto,
    description: "Null when it was known from the start",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => KnowledgeFromDto)
  from?: KnowledgeFromDto | null;

  // Its length is checked when saved: an unchanged longer one is kept.
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: `How they learned it, for the authors. At most ${KNOWLEDGE_NOTE_MAX} characters.`,
  })
  @IsOptional()
  @IsString()
  note?: string | null;
}

/** A change to who knows a record, sent in the record's own save. */
export class RecordKnowledgeDto implements RecordKnowledgeChange {
  @ApiPropertyOptional({
    type: [KnowledgeGrantDto],
    description:
      "Adds each recipient, or replaces the grant they have. The others stay as they are.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_GRANTS)
  @ValidateNested({ each: true })
  @Type(() => KnowledgeGrantDto)
  set?: KnowledgeGrantDto[];

  @ApiPropertyOptional({
    type: [KnowledgeRecipientDto],
    description:
      "Takes the knowledge away. A recipient without a grant is ignored.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_GRANTS)
  @ValidateNested({ each: true })
  @Type(() => KnowledgeRecipientDto)
  remove?: KnowledgeRecipientDto[];
}

export class ChangeKnowledgeDto
  extends RecordKnowledgeDto
  implements KnowledgeChange
{
  @ApiPropertyOptional({
    description: "For a quest, the opposite of shownToPlayers",
  })
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  @KeepAsSent()
  secret?: boolean;
}

/** The `knowledge` property of a record, an other name, or a status change. */
export const RecordKnowledge = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: RecordKnowledgeDto,
      description:
        "Who knows it while it is secret, saved in the same history entry. Authors only.",
    }),
    IsOptional(),
    ValidateNested(),
    Type(() => RecordKnowledgeDto),
  );

export class SetPlayersNowDto {
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: "The event; null clears the players' present",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  eventId?: string | null;

  @ApiProperty({
    required: false,
    description:
      "In place of an event: ISO YYYY-MM-DD in a standard calendar, the position as text in a custom one",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  date?: string;

  @ApiPropertyOptional({
    example: "2040-03",
    description:
      "In place of an event or a date: a date less exact than a day, or one in the world's own months, as written",
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_WRITTEN_DATE)
  dateWritten?: string;
}
