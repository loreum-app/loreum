import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { PrismaService } from "./prisma/prisma.service";
import { CollabGateway } from "./collab/collab-gateway";
import { QueueWorkerGate } from "./queue/queue-worker-gate";

@ApiTags("System")
@Controller()
export class AppController {
  constructor(
    private prisma: PrismaService,
    private queueWorkers: QueueWorkerGate,
    private coEditing: CollabGateway,
  ) {}

  @Get("health")
  @ApiOperation({ summary: "Health check" })
  async health() {
    const checks: Record<string, "ok" | "error"> = {};

    try {
      await this.prisma.$queryRaw`SELECT 1`;
      checks.database = "ok";
    } catch {
      checks.database = "error";
    }

    const healthy = Object.values(checks).every((v) => v === "ok");

    return {
      status: healthy ? "healthy" : "degraded",
      checks,
      // Paused in the idle slot of a blue/green deploy; the deploy script
      // reads it. See QueueWorkerGate.
      queueWorkers: this.queueWorkers.state,
      // Absent while co-editing is off.
      coEditing: this.coEditing.health(),
    };
  }
}
