import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsOptional, Matches } from "class-validator";

export class AcceptInviteDto {
  @ApiPropertyOptional({
    example: "042917",
    description:
      "The 6-digit code emailed to the invited address, for an account with another address.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.replace(/\s/g, "") : value,
  )
  @Matches(/^\d{6}$/, { message: "Enter the 6-digit code from the email" })
  code?: string;
}
