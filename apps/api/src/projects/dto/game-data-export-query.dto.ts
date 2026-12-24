import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional } from "class-validator";

export class GameDataExportQueryDto {
  @ApiPropertyOptional({
    description:
      "omit leaves out records marked secret, secret sections, secrets, and notes. Defaults to include.",
    enum: ["include", "omit"],
  })
  @IsOptional()
  @IsIn(["include", "omit"])
  secrets?: "include" | "omit";
}
