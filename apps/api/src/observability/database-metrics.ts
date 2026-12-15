import { Injectable, OnModuleInit } from "@nestjs/common";
import { Counter, Gauge } from "@prometheus-io/client";
import { PrismaService } from "../prisma/prisma.service";
import { MetricsService } from "./metrics.service";

/**
 * Publishes the Postgres connection pool's counts, read at each scrape:
 * connections in use and idle, queries waiting for a connection (a pool that
 * is too small for the load, or a database that stopped answering), and
 * connection errors since startup.
 */
@Injectable()
export class DatabaseMetrics implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit() {
    const prisma = this.prisma;
    new Gauge({
      name: "loreum_db_pool_connections",
      help: "Open Postgres connections in this process's pool, by state.",
      labelNames: ["state"],
      registers: [this.metrics.registry],
      collect() {
        const pool = prisma.connectionPoolStats();
        this.set({ state: "in_use" }, pool.total - pool.idle);
        this.set({ state: "idle" }, pool.idle);
      },
    });
    new Gauge({
      name: "loreum_db_pool_waiting_queries",
      help: "Queries waiting for a free Postgres connection.",
      registers: [this.metrics.registry],
      collect() {
        this.set(prisma.connectionPoolStats().waiting);
      },
    });
    new Counter({
      name: "loreum_db_connection_errors_total",
      help: "Postgres connections that failed after being opened.",
      registers: [this.metrics.registry],
      collect() {
        // The pool keeps the count; the counter shows it.
        this.reset();
        this.inc(prisma.connectionPoolStats().connectionErrors);
      },
    });
  }
}
