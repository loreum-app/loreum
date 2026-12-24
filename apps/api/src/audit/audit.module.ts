import { Global, Module } from "@nestjs/common";
import { ProjectsModule } from "../projects/projects.module";
import { AuditLedgerService } from "./audit-ledger.service";
import { AuditController } from "./audit.controller";
import { RecordChanges } from "./record-changes";
import { TextRestoreService } from "./text-restore.service";

@Global()
@Module({
  imports: [ProjectsModule],
  controllers: [AuditController],
  providers: [AuditLedgerService, RecordChanges, TextRestoreService],
  exports: [AuditLedgerService],
})
export class AuditModule {}
