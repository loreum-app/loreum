import { Module } from "@nestjs/common";
import { QueueModule } from "../queue/queue.module";
import { Readiness } from "./readiness";
import { ReadinessController } from "./readiness.controller";

/** Kept apart from ObservabilityModule because it needs the queue workers. */
@Module({
  imports: [QueueModule],
  controllers: [ReadinessController],
  providers: [Readiness],
})
export class ReadinessModule {}
