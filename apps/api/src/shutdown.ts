import type { Server, ServerResponse } from "http";
import type {
  INestApplication,
  INestApplicationContext,
  LoggerService,
} from "@nestjs/common";
import { CollabGateway } from "./collab/collab-gateway";
import { QueueWorkerGate } from "./queue/queue-worker-gate";

/** The parts of the running API that shutDown stops, in order. */
export interface ShutdownSteps {
  sockets: Pick<CollabGateway, "stop">;
  server: Pick<Server, "close" | "prependListener">;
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
  await closeServer(steps.server);
  await steps.workers.stop();
  await steps.closeApp();
}

/**
 * Stops accepting connections and resolves when the open ones ended. Node
 * goes on answering requests over a connection that a client keeps open, so
 * a client that sends them often enough, such as the reverse proxy, would
 * keep the server open. Each is therefore told to connect anew.
 */
function closeServer(server: ShutdownSteps["server"]): Promise<void> {
  // Before the app's own listener, which may answer at once.
  server.prependListener("request", (_req, res: ServerResponse) => {
    res.setHeader("Connection", "close");
  });
  return new Promise((resolve) => server.close(() => resolve()));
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
  onStopSignal(logger, "finishing open requests and queue jobs", () =>
    shutDown({
      sockets: app.get(CollabGateway),
      server: app.getHttpServer() as Server,
      workers: app.get(QueueWorkerGate),
      closeApp: () => app.close(),
    }),
  );
}

/** The same for a process that only runs queue jobs (restore-worker.ts). */
export function shutDownWorkerOnSignals(
  app: INestApplicationContext,
  logger: LoggerService,
): void {
  onStopSignal(logger, "finishing the running job", async () => {
    await app.get(QueueWorkerGate).stop();
    await app.close();
  });
}

function onStopSignal(
  logger: LoggerService,
  doing: string,
  stop: () => Promise<void>,
): void {
  let stopping = false;
  const onSignal = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    logger.log(`${signal}: ${doing}`);
    stop().then(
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
