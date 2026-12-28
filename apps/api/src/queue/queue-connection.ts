import { BullModule } from "@nestjs/bullmq";
import { AppConfig } from "../config/app.config";
import { FAILED_JOB_RETENTION } from "./retry-ladder";

/** The connection and defaults of every queue, in each process that uses one. */
export const queueConnection = () =>
  BullModule.forRootAsync({
    inject: [AppConfig],
    useFactory: (config: AppConfig) => {
      const url = new URL(config.redis.url);
      return {
        // Applies to every queue and worker (see AppConfig.queuePrefix).
        prefix: config.queuePrefix,
        connection: {
          host: url.hostname,
          port: parseInt(url.port) || 6379,
        },
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: "exponential",
            delay: 1000,
          },
          removeOnComplete: 10,
          removeOnFail: FAILED_JOB_RETENTION,
        },
      };
    },
  });
