import { ApiPropertyOptional } from "@nestjs/swagger";
import type { ImportQuestsRequest } from "@loreum/types";
import { IsBoolean, IsOptional } from "class-validator";
import { KeepAsSent } from "../../common/validation/keep-as-sent";

export class ImportQuestsDto implements ImportQuestsRequest {
  @ApiPropertyOptional({
    default: false,
    description: "Report what would move, and change nothing",
  })
  @IsOptional()
  @KeepAsSent()
  @IsBoolean()
  dryRun?: boolean;
}
