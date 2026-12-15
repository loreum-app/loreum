import { Controller, Get, Header, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { Readiness } from "./readiness";

/**
 * Readiness for an external uptime checker. Public, so the body says only
 * whether the API is ready; which dependency failed is in the API log and
 * in loreum_readiness_check. GET /v1/health is the older liveness route.
 */
@ApiTags("System")
@Controller("ready")
export class ReadinessController {
  constructor(private readonly readiness: Readiness) {}

  @Get()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary:
      "Readiness: 200 when the API can serve requests, 503 when a dependency is down",
  })
  async ready(@Res({ passthrough: true }) res: Response) {
    const { ready } = await this.readiness.check();
    res.status(ready ? 200 : 503);
    return { status: ready ? "ready" : "unavailable" };
  }
}
