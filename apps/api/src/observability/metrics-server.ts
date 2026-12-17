import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from "@nestjs/common";
import { AppConfig } from "../config/app.config";
import { MetricsService } from "./metrics.service";

/** The scrape server accepts connections from this host only. */
export const METRICS_HOST = "127.0.0.1";

/**
 * Serves GET /metrics for Prometheus on METRICS_HOST:METRICS_PORT, a server
 * of its own beside the public API. Nothing routes to it from outside: the
 * reverse proxy and Cloudflare reach only the API port, and a connection to
 * this port from another host is refused by the operating system. So it needs
 * no token and is not rate limited, and its scrapes are not counted as API
 * requests. The agent that ships metrics to the monitoring host (Grafana
 * Alloy) runs on the same machine and scrapes it over loopback.
 *
 * Off while METRICS_PORT is unset. A port that is taken stops startup, so a
 * misconfiguration is noticed at deploy.
 */
@Injectable()
export class MetricsServer
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(MetricsServer.name);
  private server?: Server;

  constructor(
    private readonly metrics: MetricsService,
    private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap() {
    const port = this.config.observability.metricsPort;
    if (port === null) return;
    const server = createServer((req, res) => {
      const path = (req.url ?? "").split("?")[0];
      if (req.method !== "GET" || path !== "/metrics") {
        res.writeHead(404).end();
        return;
      }
      this.metrics.registry.metrics().then(
        (body) => {
          res.writeHead(200, {
            "content-type": this.metrics.registry.contentType,
          });
          res.end(body);
        },
        (error: Error) => {
          this.logger.error(`Could not collect metrics: ${error.message}`);
          res.writeHead(500).end();
        },
      );
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, METRICS_HOST, () => {
        server.off("error", reject);
        resolve();
      });
    });
    this.server = server;
    this.logger.log(
      `Metrics at http://${METRICS_HOST}:${this.listeningOn()?.port}/metrics`,
    );
  }

  async onApplicationShutdown() {
    const server = this.server;
    if (!server) return;
    this.server = undefined;
    // A scraper keeps its connection open between scrapes; close() alone
    // would wait for it.
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** The address and port the server listens on, or null while it is off. */
  listeningOn(): AddressInfo | null {
    return (this.server?.address() as AddressInfo | null | undefined) ?? null;
  }
}
