import { Module } from "@nestjs/common";
import { ScriptSheetsController } from "./script-sheets.controller";
import { ScriptSheetsService } from "./script-sheets.service";

@Module({
  controllers: [ScriptSheetsController],
  providers: [ScriptSheetsService],
})
export class ScriptSheetsModule {}
