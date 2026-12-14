import { Global, MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { AbuseMonitor } from "./abuse-monitor";
import { createTransport } from "nodemailer";
import { AppConfig } from "../config/app.config";
import { ALERT_MAIL_TRANSPORT, OperatorAlerts } from "./operator-alerts";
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
        return createTransport({
          host: email.smtp.host,
          port: email.smtp.port,
          // Port 465 is SMTP over TLS; other ports upgrade with STARTTLS.
          secure: email.smtp.port === 465,
          ...(email.smtp.auth && { auth: email.smtp.auth }),
        });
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
