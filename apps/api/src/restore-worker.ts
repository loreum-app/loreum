// Must stay the first import; see instrument.ts.
import "./instrument";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppConfig } from "./config/app.config";
import { QueueWorkerGate } from "./queue/queue-worker-gate";
import { RestoreWorkerModule } from "./restore-worker.module";
import { shutDownWorkerOnSignals } from "./shutdown";
import { RestoreWorkerPresence } from "./world-restore/restore-worker-presence";

/**
 * Runs the jobs of world restores in a process of their own, so that the
 * memory one takes is none of the API's. The API leaves them to it while
 * WORLD_RESTORE_WORKER is "separate". See docs/DEPLOYMENT.md.
 */
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(RestoreWorkerModule);
  const logger = new Logger("RestoreWorker");
  const { enabled, worker } = app.get(AppConfig).worldRestore;
  if (worker !== "separate") {
    logger.warn(
      'WORLD_RESTORE_WORKER isn\'t "separate" here. The API runs restores too unless it is set there.',
    );
  }
  const workers = app.get(QueueWorkerGate);
  await app
    .get(RestoreWorkerPresence)
    .announceWhile(() => workers.state === "running");
  shutDownWorkerOnSignals(app, new Logger("Shutdown"));
  logger.log(
    enabled ? "Ready to restore worlds" : "Ready; WORLD_RESTORE_ENABLED is off",
  );
}
void bootstrap();
