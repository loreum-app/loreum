import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type {
  CreateInviteRequest,
  InviteExpiryDays,
  MemberRole,
} from "@loreum/types";

export const INVITE_EXPIRY_DAYS: readonly InviteExpiryDays[] = [1, 7, 30];
/** The most people one player link can admit. */
export const MAX_INVITE_USES = 10;

export class CreateInviteDto implements CreateInviteRequest {
  @ApiProperty({ enum: ["AUTHOR", "PLAYER"] })
  @IsIn(["AUTHOR", "PLAYER"])
  role!: MemberRole;

  @ApiPropertyOptional({
    description: "Author/GM invites: join with admin rights. On by default.",
  })
  @IsOptional()
  @IsBoolean()
  isAdmin?: boolean;

  @ApiPropertyOptional({
    description:
      "How many people the link admits. Player links without a character only; others work once.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_INVITE_USES)
  maxUses?: number;

  @ApiProperty({ enum: INVITE_EXPIRY_DAYS })
  @IsIn([...INVITE_EXPIRY_DAYS])
  expiresInDays!: InviteExpiryDays;

  @ApiPropertyOptional({
    description: "Player invites: a character, by id, assigned on joining.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  characterId?: string;

  @ApiPropertyOptional({ description: "Who the link is for." })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  label?: string;
}
