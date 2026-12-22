import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type {
  CreateInviteRequest,
  InviteExpiryDays,
  MemberRole,
} from "@loreum/types";

export const INVITE_EXPIRY_DAYS: readonly InviteExpiryDays[] = [1, 7, 30];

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

  @ApiProperty({
    example: "sam@example.com",
    description:
      "The address the invite is for. Loreum emails the link to it, and only that address's verified account can accept. Stored lowercased.",
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  @MaxLength(254)
  @IsEmail({}, { message: "Enter an email address" })
  email!: string;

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
}
