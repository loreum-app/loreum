import { ApiProperty } from "@nestjs/swagger";
import { Matches } from "class-validator";
import type { DismissProblemRequest } from "@loreum/types";

export class DismissProblemDto implements DismissProblemRequest {
  @ApiProperty({ description: "The problem's key, as the check returned it" })
  @Matches(/^[0-9a-f]{40}$/, { message: "key is not a problem's key." })
  key!: string;
}
