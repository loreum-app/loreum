import { AsyncLocalStorage } from "node:async_hooks";
import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
import { PrismaPg } from "@prisma/adapter-pg";
import type pg from "pg";
import { Prisma, PrismaClient } from "../../generated/prisma/client";
import { createPgPool } from "./pg-adapter";
import { WORLD_COPY_MODELS } from "./world-copy";

type Tx = Prisma.TransactionClient;

/** The connection pool's counts, read for metrics. */
export interface ConnectionPoolStats {
  /** Open connections, idle or in use. */
  total: number;
  idle: number;
  /** Queries waiting for a free connection. */
  waiting: number;
  /** Errors reported by pooled connections since startup. */
  connectionErrors: number;
}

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
  private readonly pool: pg.Pool;
  /** The most connections this process opens. */
  readonly connectionPoolSize: number;
  private readonly errors: { count: number };

  constructor() {
    // The service owns the pool, rather than the adapter, so it can report
    // the pool's counts; onModuleDestroy ends it.
    // Size it so every API process's pool fits in Postgres's
    // max_connections. 10 is pg's own default.
    const poolSize = positiveIntegerFromEnv("DATABASE_POOL_SIZE", 10);
    const pool = createPgPool({
      connectionString: process.env.DATABASE_URL,
      max: poolSize,
      // Every wait for a lock, advisory or row, gives up after this with a
      // lock_not_available error that clients are told to retry. Without it a
      // request queued behind a long batch would hold its pool connection for
      // as long as the batch runs, and enough of them would starve the pool.
      lock_timeout: positiveIntegerFromEnv("DATABASE_LOCK_TIMEOUT_MS", 10_000),
    });
    // A connection that breaks (Postgres restarted, the network dropped) is
    // reported here; the pool replaces it on the next query.
    const errors = { count: 0 };
    const logger = new Logger("Database");
    const onError = (error: Error) => {
      errors.count += 1;
      logger.warn(`A database connection failed: ${error.message}`);
    };
    const adapter = new PrismaPg(pool, {
      onPoolError: onError,
      onConnectionError: onError,
    });
    // `sequence`, `xactId`, `rowsXactId`, and `historyCompleteFrom` are BigInts
    // used only inside the API; JSON cannot encode them. `replacedRows` can
    // hold secrets and long texts, and a project's snapshot must not hold
    // `restoringUntil`, which an undo would write back. For the world copies,
    // see WORLD_COPY_MODELS.
    super({
      adapter,
      omit: {
        ledgerEntry: {
          sequence: true,
          xactId: true,
          replacedRows: true,
          rowsVersion: true,
          rowsXactId: true,
          xactStartedAt: true,
          restoreId: true,
          importId: true,
        },
        project: { historyCompleteFrom: true, restoringUntil: true },
        ...Object.fromEntries(
          WORLD_COPY_MODELS.map((model) => [model, { projectId: true }]),
        ),
      },
    });
    this.pool = pool;
    this.connectionPoolSize = poolSize;
    this.errors = errors;

    // Routes queries to the shared transaction while one is active. Methods
    // are bound to the real client, whose internals don't work on a proxy.
    return new Proxy(this, {
      get(target, prop) {
        const tx = target.shared.getStore();
        if (tx && typeof prop === "string") {
          const joined = (tx as unknown as Record<string, unknown>)[prop];
          if (MODEL_DELEGATES.has(prop)) return joined;
          // Bound, because a raw query runs on the client that it's called on.
          if (RAW_QUERIES.has(prop)) {
            return (joined as (...args: unknown[]) => unknown).bind(tx);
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
    await this.pool.end();
  }

  connectionPoolStats(): ConnectionPoolStats {
    return {
      total: this.pool.totalCount,
      idle: this.pool.idleCount,
      waiting: this.pool.waitingCount,
      connectionErrors: this.errors.count,
    };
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
