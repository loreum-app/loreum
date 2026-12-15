import { AsyncLocalStorage } from "node:async_hooks";
import { Injectable, OnModuleInit, OnModuleDestroy } from "@nestjs/common";
import { Prisma, PrismaClient } from "../../generated/prisma/client";
import { createPgAdapter } from "./pg-adapter";
import { WORLD_COPY_MODELS } from "./world-copy";

type Tx = Prisma.TransactionClient;

/** Model delegate names on the client: "entity", "ledgerEntry", ... */
const MODEL_DELEGATES = new Set<string>(
  Object.values(Prisma.ModelName).map(
    (name) => name.charAt(0).toLowerCase() + name.slice(1),
  ),
);
const RAW_QUERIES = new Set<string>([
  "$queryRaw",
  "$executeRaw",
  "$queryRawUnsafe",
  "$executeRawUnsafe",
]);

/**
 * The Prisma client. Besides ordinary use, it can run a block of code in one
 * shared transaction (see runInSharedTransaction): while the block runs,
 * every query made through this service, by any service, joins that
 * transaction, and $transaction calls run inside it instead of opening their
 * own. That lets an MCP write tool run many service calls as one atomic
 * write without each service taking a transaction parameter, and lets reads
 * in later calls see rows written by earlier ones.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly shared = new AsyncLocalStorage<Tx>();

  constructor() {
    const adapter = createPgAdapter({
      connectionString: process.env.DATABASE_URL,
      // Size it so every API process's pool fits in Postgres's
      // max_connections. 10 is pg's own default.
      max: positiveIntegerFromEnv("DATABASE_POOL_SIZE", 10),
      // Every wait for a lock, advisory or row, gives up after this with a
      // lock_not_available error that clients are told to retry. Without it a
      // request queued behind a long batch would hold its pool connection for
      // as long as the batch runs, and enough of them would starve the pool.
      lock_timeout: positiveIntegerFromEnv("DATABASE_LOCK_TIMEOUT_MS", 10_000),
    });
    // `sequence` and `xactId` are BigInts used only for ordering and export
    // cursors; JSON cannot encode them. For the world copies, see
    // WORLD_COPY_MODELS.
    super({
      adapter,
      omit: {
        ledgerEntry: { sequence: true, xactId: true },
        ...Object.fromEntries(
          WORLD_COPY_MODELS.map((model) => [model, { projectId: true }]),
        ),
      },
    });

    // Routes queries to the shared transaction while one is active. Methods
    // are bound to the real client, whose internals don't work on a proxy.
    return new Proxy(this, {
      get(target, prop) {
        const tx = target.shared.getStore();
        if (tx && typeof prop === "string") {
          if (MODEL_DELEGATES.has(prop) || RAW_QUERIES.has(prop)) {
            return (tx as unknown as Record<string, unknown>)[prop];
          }
          if (prop === "$transaction") return joinTransaction(tx);
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /** The shared transaction the current call runs in, if any. */
  sharedTransaction(): Tx | undefined {
    return this.shared.getStore();
  }

  /**
   * Runs `work` in one transaction that every query through this service
   * joins until `work` settles (see the class comment). Commits when it
   * resolves and rolls everything back when it throws. Not reentrant.
   */
  async runInSharedTransaction<T>(
    work: (tx: Tx) => Promise<T>,
    options: { maxWait: number; timeout: number },
  ): Promise<T> {
    if (this.shared.getStore()) {
      throw new Error("A shared transaction is already running.");
    }
    return this.$transaction(
      (tx) => this.shared.run(tx, () => work(tx)),
      options,
    );
  }
}

function positiveIntegerFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer, got "${raw}".`);
  }
  return value;
}

/**
 * $transaction inside a shared transaction: the callback form runs in it, and
 * the array form runs its queries (already bound to it) in order.
 */
function joinTransaction(tx: Tx) {
  return (arg: unknown) => {
    if (typeof arg === "function") {
      return (arg as (tx: Tx) => Promise<unknown>)(tx);
    }
    return (async () => {
      const results: unknown[] = [];
      for (const query of arg as Promise<unknown>[]) results.push(await query);
      return results;
    })();
  };
}
