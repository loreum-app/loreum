import { Transform } from "class-transformer";
import { IsEmail, Matches, MaxLength } from "class-validator";
import { ApiProperty } from "@nestjs/swagger";

export class VerifyEmailCodeDto {
  @ApiProperty({
    example: "042917",
    description: "The 6-digit code emailed to the account.",
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.replace(/\s/g, "") : value,
  )
  @Matches(/^\d{6}$/, { message: "Enter the 6-digit code from the email" })
  code!: string;
}

export class ChangeEmailDto {
  @ApiProperty({ example: "frodo@shire.example" })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @MaxLength(254)
  @IsEmail({}, { message: "Enter an email address" })
  email!: string;
}
