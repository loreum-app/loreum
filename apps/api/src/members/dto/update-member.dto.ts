import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type {
  KeepMemberRequest,
  MemberRole,
  SetMemberCharactersRequest,
  UpdateMemberRequest,
} from "@loreum/types";

export class UpdateMemberDto implements UpdateMemberRequest {
  @ApiPropertyOptional({ enum: ["AUTHOR", "PLAYER"] })
  @IsOptional()
  @IsIn(["AUTHOR", "PLAYER"])
  role?: MemberRole;

  @ApiPropertyOptional({ description: "Authors/GMs only: admin rights." })
  @IsOptional()
  @IsBoolean()
  isAdmin?: boolean;
}

/** The most characters one member can play. */
export const MAX_CHARACTERS_PER_MEMBER = 50;

export class SetMemberCharactersDto implements SetMemberCharactersRequest {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(MAX_CHARACTERS_PER_MEMBER)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  entityIds!: string[];
}

export class KeepMemberDto implements KeepMemberRequest {
  @ApiProperty({
    description:
      "Keep the member active while the plan doesn't cover everyone.",
  })
  @IsBoolean()
  kept!: boolean;
}
