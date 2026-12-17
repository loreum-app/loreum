import { Transform } from "class-transformer";
import { IsBoolean, IsEmail, MaxLength, ValidateIf } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";
import type { UpdateOperatorAlertSettingsRequest } from "@loreum/types";

export class UpdateOperatorAlertSettingsDto implements UpdateOperatorAlertSettingsRequest {
  @ApiProperty({ example: true })
  @IsBoolean()
  enabled!: boolean;

  @ApiProperty({
    example: "ops@example.com",
    nullable: true,
    type: String,
    description: "Null or empty sends alerts to the sign-in email.",
  })
  // A blank field means "my sign-in email".
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() || null : value,
  )
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @MaxLength(254)
  @IsEmail({}, { message: "Enter an email address" })
  email!: string | null;
}
