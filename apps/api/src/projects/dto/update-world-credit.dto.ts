import { Transform } from "class-transformer";
import {
  IsEnum,
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type { WorldCreditKind, WorldCreditSetting } from "@loreum/types";
import {
  CREDIT_NAME_MAX,
  HTTP_URL,
  trimToNull,
  URL_MAX,
} from "../../profiles/profile-rules";

const CREDIT_KINDS = ["NONE", "PROFILE", "CUSTOM"] as const;

/** Name and URL are read only for CUSTOM credits and ignored otherwise. */
export class UpdateWorldCreditDto implements WorldCreditSetting {
  @ApiProperty({ enum: CREDIT_KINDS })
  @IsEnum(CREDIT_KINDS)
  kind!: WorldCreditKind;

  @ApiProperty({ example: "Gray Owl Studio", nullable: true, type: String })
  @Transform(trimToNull)
  @ValidateIf((dto: UpdateWorldCreditDto) => dto.kind === "CUSTOM")
  @IsString({ message: "A custom credit needs a name" })
  @MinLength(1, { message: "A custom credit needs a name" })
  @MaxLength(CREDIT_NAME_MAX)
  name!: string | null;

  @ApiProperty({ nullable: true, type: String })
  @Transform(trimToNull)
  @ValidateIf(
    (dto: UpdateWorldCreditDto) => dto.kind === "CUSTOM" && dto.url != null,
  )
  @IsString()
  @MaxLength(URL_MAX)
  @IsUrl(HTTP_URL, { message: "The credit link must be an http or https URL" })
  url!: string | null;
}
