import { Global, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { AbuseMonitor } from "./abuse-monitor";
import { createTransport } from "nodemailer";
import { AppConfig } from "../config/app.config";
import {
  ALERT_MAIL_TRANSPORT,
  OperatorAlerts,
  alertTransportOptions,
} from "./operator-alerts";
import { RedisHealth } from "./redis-health";
import { MetricsController } from "./metrics.controller";
import { MetricsService } from "./metrics.service";
import { RequestMetricsMiddleware } from "./request-metrics.middleware";

@Global()
@Module({
  controllers: [MetricsController],
  providers: [
    MetricsService,
    AbuseMonitor,
    OperatorAlerts,
    RedisHealth,
    {
      provide: ALERT_MAIL_TRANSPORT,
      inject: [AppConfig],
      useFactory: (config: AppConfig) => {
        const email = config.observability.alertEmail;
        if (!email) return null;
        return createTransport(alertTransportOptions(email));
      },
    },
  ],
  exports: [MetricsService, AbuseMonitor, OperatorAlerts],
})
export class ObservabilityModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestMetricsMiddleware).forRoutes("*path");
  }
}
