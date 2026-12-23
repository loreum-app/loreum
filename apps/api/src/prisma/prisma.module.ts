import { Global, Module } from "@nestjs/common";
import { PrismaService } from "./prisma.service";
import { CommittedReads } from "./committed-reads";

@Global()
@Module({
  providers: [PrismaService, CommittedReads],
  exports: [PrismaService, CommittedReads],
})
export class PrismaModule {}
