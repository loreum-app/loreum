import { Global, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { AbuseMonitor } from "./abuse-monitor";
import { AdminMetricsController } from "./admin-metrics.controller";
import { AdminMetricsService } from "./admin-metrics.service";
import { OperatorAlerts } from "./operator-alerts";
import { RedisHealth } from "./redis-health";
import { DatabaseMetrics } from "./database-metrics";
import { MetricsServer } from "./metrics-server";
import { MetricsService } from "./metrics.service";
import { OperatorRecipients } from "./operator-recipients";
import { OperatorAlertSettingsController } from "./operator-alert-settings.controller";
import { RequestMetricsMiddleware } from "./request-metrics.middleware";
import { noStore } from "../common/no-store";

@Global()
@Module({
  controllers: [AdminMetricsController, OperatorAlertSettingsController],
  providers: [
    MetricsService,
    MetricsServer,
    DatabaseMetrics,
    OperatorRecipients,
    AdminMetricsService,
    AbuseMonitor,
    OperatorAlerts,
    RedisHealth,
  ],
  exports: [MetricsService, AbuseMonitor, OperatorAlerts, OperatorRecipients],
})
export class ObservabilityModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestMetricsMiddleware, noStore).forRoutes("*path");
  }
}
