import * as crypto from "crypto";
import {
  Controller,
  Get,
  NotFoundException,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { AppConfig } from "../config/app.config";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { extractBearerToken } from "../common/utils/bearer";
import { MetricsService } from "./metrics.service";

const digest = (value: string) =>
  crypto.createHash("sha256").update(value).digest();

/**
 * Prometheus scrape endpoint. Disabled until METRICS_TOKEN is set. The token
 * is compared in constant time (both sides are hashed to one length first),
 * and the route is rate limited so it cannot be guessed by trying.
 */
@ApiExcludeController()
@Throttle(THROTTLE_TIERS.metrics)
@Controller("metrics")
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly config: AppConfig,
  ) {}

  @Get()
  async scrape(@Req() req: Request, @Res() res: Response) {
    const expected = this.config.observability.metricsToken;
    if (!expected) throw new NotFoundException();

    const given = extractBearerToken(req.headers.authorization);
    if (!given || !crypto.timingSafeEqual(digest(given), digest(expected))) {
      throw new UnauthorizedException();
    }

    res.setHeader("Content-Type", this.metrics.registry.contentType);
    res.send(await this.metrics.registry.metrics());
  }
}
