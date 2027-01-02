import { All, Controller, Req, Res, UseGuards } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { THROTTLE_TIERS } from "../throttle/throttle-tiers";
import { Request, Response } from "express";
import { McpAuthGuard } from "./mcp-auth.guard";
import { McpService } from "./mcp.service";
import { WorldAccess } from "../world-access/world-access.decorator";

/**
 * Streamable HTTP MCP endpoint.
 *
 *   /v1/mcp/:projectSlug  — canonical per-project URL. Accepts project API keys
 *                            and OAuth access tokens (RFC 8707 audience-bound).
 *                            Unauthenticated requests get a 401 whose
 *                            WWW-Authenticate header points at the project's
 *                            protected-resource metadata, which is how claude.ai,
 *                            Claude Code, and Cursor discover the OAuth server.
 *   /v1/mcp               — legacy project-less URL; API keys only (the key
 *                            already pins the project).
 *
 * All HTTP methods are forwarded: the SDK answers POST (JSON-RPC), GET/DELETE
 * (405 in stateless mode for 2025-era clients), and the 2026-07-28 request
 * envelope. Auth failures are decided here, before the SDK sees the request.
 *
 * The body is read from the request, past the pipes: each tool checks its own
 * arguments, and one that takes a file takes more text than a record's field.
 *
 * Rate limits are per credential (see AppThrottlerGuard) and higher than the
 * API default: one agent turn legitimately bursts a handshake, tools/list, and
 * several parallel tool calls within a second.
 */
@ApiExcludeController()
@Controller("mcp")
@Throttle(THROTTLE_TIERS.mcp)
@UseGuards(McpAuthGuard)
export class McpController {
  constructor(private mcpService: McpService) {}

  @WorldAccess("mcp")
  @All(":projectSlug")
  handleProject(@Req() req: Request, @Res() res: Response) {
    return this.mcpService.handle(req, res, req.body);
  }

  @All()
  handleLegacy(@Req() req: Request, @Res() res: Response) {
    return this.mcpService.handle(req, res, req.body);
  }
}
