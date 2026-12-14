import { Global, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { AbuseMonitor } from "./abuse-monitor";
import { OperatorAlerts } from "./operator-alerts";
import { RedisHealth } from "./redis-health";
import { MetricsController } from "./metrics.controller";
import { MetricsService } from "./metrics.service";
import { RequestMetricsMiddleware } from "./request-metrics.middleware";

@Global()
@Module({
  controllers: [MetricsController],
  providers: [MetricsService, AbuseMonitor, OperatorAlerts, RedisHealth],
  exports: [MetricsService, AbuseMonitor, OperatorAlerts],
})
export class ObservabilityModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestMetricsMiddleware).forRoutes("*path");
  }
}
