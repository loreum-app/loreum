import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type {
  AddNoteToWorldRequest,
  CreateMemberNoteRequest,
  NoteAudience,
  UpdateMemberNoteRequest,
} from "@loreum/types";
import { PROSE_MAX } from "../../common/prose-limits";

export const NOTE_AUDIENCES: readonly NoteAudience[] = [
  "PRIVATE",
  "GM",
  "PARTY",
];
export const NOTE_TITLE_MAX = 200;

/**
 * A query flag sent as "true" or "false". Reads the raw value: implicit
 * conversion would already have turned "false" into true.
 */
const queryBoolean = ({
  obj,
  key,
}: {
  obj: Record<string, unknown>;
  key: string;
}) => {
  const raw = obj[key];
  return raw === "true" ? true : raw === "false" ? false : raw;
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class ListMemberNotesQueryDto {
  @ApiPropertyOptional({ enum: NOTE_AUDIENCES })
  @IsOptional()
  @IsIn(NOTE_AUDIENCES)
  audience?: NoteAudience;

  @ApiPropertyOptional({ description: "Only notes the caller wrote." })
  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  mine?: boolean;

  @ApiPropertyOptional({
    description: "true: only session notes; false: only other notes.",
  })
  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  session?: boolean;

  @ApiPropertyOptional({ description: "Only session notes about this event." })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  eventId?: string;
}

class MemberNoteFieldsDto {
  @ApiPropertyOptional({
    description: "Makes it a session note about this timeline event.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(100)
  timelineEventId?: string | null;

  @ApiPropertyOptional({ description: "The day the session was played." })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(DATE_ONLY, { message: "sessionDate must be YYYY-MM-DD." })
  @IsDateString({ strict: true })
  sessionDate?: string | null;
}

export class CreateMemberNoteDto
  extends MemberNoteFieldsDto
  implements CreateMemberNoteRequest
{
  @ApiProperty()
  @IsString()
  @Matches(/\S/, { message: "Give the note a title." })
  @MaxLength(NOTE_TITLE_MAX)
  title!: string;

  @ApiProperty({ description: "Markdown, with [[links]]." })
  @IsString()
  @MaxLength(PROSE_MAX)
  body!: string;

  @ApiPropertyOptional({ enum: NOTE_AUDIENCES, default: "PRIVATE" })
  @IsOptional()
  @IsIn(NOTE_AUDIENCES)
  audience?: NoteAudience;
}

export class UpdateMemberNoteDto
  extends MemberNoteFieldsDto
  implements UpdateMemberNoteRequest
{
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: "Give the note a title." })
  @MaxLength(NOTE_TITLE_MAX)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  body?: string;

  @ApiPropertyOptional({ enum: NOTE_AUDIENCES })
  @IsOptional()
  @IsIn(NOTE_AUDIENCES)
  audience?: NoteAudience;

  @ApiPropertyOptional({
    description:
      "The note's updatedAt as loaded. If the note changed since, the API answers 409.",
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  baseUpdatedAt?: string;
}

export class AddNoteToWorldDto implements AddNoteToWorldRequest {
  @ApiProperty({
    enum: ["event", "lore"],
    description:
      "event: append to the event's description. lore: a new lore article about the event.",
  })
  @IsIn(["event", "lore"])
  to!: "event" | "lore";
}
