import { Global, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { AbuseMonitor } from "./abuse-monitor";
import { AdminMetricsController } from "./admin-metrics.controller";
import { AdminMetricsService } from "./admin-metrics.service";
import { OperatorAlerts } from "./operator-alerts";
import { RedisHealth } from "./redis-health";
import { MetricsController } from "./metrics.controller";
import { MetricsService } from "./metrics.service";
import { RequestMetricsMiddleware } from "./request-metrics.middleware";

@Global()
@Module({
  controllers: [MetricsController, AdminMetricsController],
  providers: [
    MetricsService,
    AdminMetricsService,
    AbuseMonitor,
    OperatorAlerts,
    RedisHealth,
  ],
  exports: [MetricsService, AbuseMonitor, OperatorAlerts],
})
export class ObservabilityModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestMetricsMiddleware).forRoutes("*path");
  }
}
