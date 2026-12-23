import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type {
  CreateQuestRequest,
  QuestStatus,
  UpdateQuestRequest,
} from "@loreum/types";
import { QuestStatus as QuestStatuses } from "../../../generated/prisma/client";
import { PROSE_MAX } from "../../common/prose-limits";
import { KeepAsSent } from "../../common/validation/keep-as-sent";
import { IsReferenceSafeName } from "../../references/name-rules";
import { QUEST_FIELD_LIMITS } from "../field-limits";

/** The fields a quest has besides its name; each may be left out. */
class QuestDetailsDto {
  @ApiPropertyOptional({
    nullable: true,
    maxLength: PROSE_MAX,
    description: "Players read it once the quest is shown to them",
  })
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  summary?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: PROSE_MAX,
    description: "For authors only",
  })
  @IsOptional()
  @IsString()
  @MaxLength(PROSE_MAX)
  notes?: string | null;

  @ApiPropertyOptional({ enum: QuestStatuses })
  // Present means set: null is refused, not read as "keep".
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(Object.values(QuestStatuses))
  status?: QuestStatus;

  @ApiPropertyOptional({
    nullable: true,
    description: "Id of the character who gives the quest",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  giverId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Id of a location" })
  @IsOptional()
  @IsString()
  @MinLength(1)
  locationId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: "500 gold" })
  @IsOptional()
  @IsString()
  @MaxLength(QUEST_FIELD_LIMITS.reward)
  reward?: string | null;

  @ApiPropertyOptional({ nullable: true, example: "3-5" })
  @IsOptional()
  @IsString()
  @MaxLength(QUEST_FIELD_LIMITS.recommendedLevel)
  recommendedLevel?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: "Id of the part of a work the quest belongs to",
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  chapterId?: string | null;

  @ApiPropertyOptional({
    default: false,
    description:
      "Whether players see the quest's name, summary, status, giver, and reward",
  })
  @ValidateIf((_, value) => value !== undefined)
  @KeepAsSent()
  @IsBoolean()
  shownToPlayers?: boolean;
}

export class CreateQuestDto
  extends QuestDetailsDto
  implements CreateQuestRequest
{
  @ApiProperty({ example: "The Quiet Relay" })
  @IsString()
  @MinLength(1)
  @MaxLength(QUEST_FIELD_LIMITS.name)
  @IsReferenceSafeName()
  name!: string;
}

export class UpdateQuestDto
  extends QuestDetailsDto
  implements UpdateQuestRequest
{
  @ApiPropertyOptional({ example: "The Quiet Relay" })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(QUEST_FIELD_LIMITS.name)
  @IsReferenceSafeName()
  name?: string;
}
