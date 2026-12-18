import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { PrismaClient } from "../../generated/prisma/client";
import { createPgAdapter } from "./pg-adapter";

/**
 * A small separate pool for reading the committed state of a world while a
 * write transaction holds a connection of the main pool (see
 * AuditLedgerService.picturesItHides). Taking that read from the main pool
 * could wait forever once every connection belongs to a transaction waiting
 * for the same read; this pool's connections never wait on a transaction.
 */
@Injectable()
export class CommittedReads extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({
      adapter: createPgAdapter({
        connectionString: process.env.DATABASE_URL,
        max: 3,
      }),
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
