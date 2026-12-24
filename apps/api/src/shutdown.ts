import type { Server } from "http";
import type { INestApplication, LoggerService } from "@nestjs/common";
import { CollabGateway } from "./collab/collab-gateway";
import { QueueWorkerGate } from "./queue/queue-worker-gate";

/** The parts of the running API that shutDown stops, in order. */
export interface ShutdownSteps {
  sockets: Pick<CollabGateway, "stop">;
  server: Pick<Server, "close">;
  workers: Pick<QueueWorkerGate, "stop">;
  /** Runs Nest's shutdown hooks: closes Prisma, Redis, queues, metrics. */
  closeApp: () => Promise<void>;
}

/**
 * Stops the API so that work under way finishes: co-edited texts are stored
 * and their sockets closed, because the HTTP server waits for open sockets
 * and they would never end by themselves. Then the HTTP server stops
 * accepting connections and waits for open requests (an MCP tool call
 * streams its answer until done), the queue workers pause after their
 * running jobs, and only then do the providers close their connections.
 *
 * Nest's enableShutdownHooks is not used because it runs onModuleDestroy,
 * which disconnects Prisma and Redis, before it closes the HTTP server, so
 * requests still open would fail.
 */
export async function shutDown(steps: ShutdownSteps): Promise<void> {
  await steps.sockets.stop();
  await new Promise<void>((resolve) => steps.server.close(() => resolve()));
  await steps.workers.stop();
  await steps.closeApp();
}

/**
 * Calls shutDown on the first SIGINT (PM2's stop signal) or SIGTERM, then
 * exits. PM2 kills the process if it takes longer than the app's
 * kill_timeout (ops/deploy/ecosystem.config.cjs).
 */
export function shutDownOnSignals(
  app: INestApplication,
  logger: LoggerService,
): void {
  let stopping = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    logger.log(`${signal}: finishing open requests and queue jobs`);
    shutDown({
      sockets: app.get(CollabGateway),
      server: app.getHttpServer() as Server,
      workers: app.get(QueueWorkerGate),
      closeApp: () => app.close(),
    }).then(
      () => process.exit(0),
      (error: Error) => {
        logger.error(`Shutdown failed: ${error.message}`, error.stack);
        process.exit(1);
      },
    );
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}
