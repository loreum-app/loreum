import { json, RequestHandler } from "express";

/** Where the MCP endpoints are mounted, with the global prefix. */
export const MCP_PATH = "/v1/mcp";

/**
 * Largest MCP request body. upload_image takes an image of up to 8 MB as
 * base64, which is a third larger, so the API's 100 kB JSON default would
 * refuse it before the tool could.
 */
export const MCP_BODY_LIMIT = "12mb";

/**
 * JSON parsing for MCP requests with MCP_BODY_LIMIT. Mount it at MCP_PATH
 * before the app initializes; Nest's global parser then skips these
 * requests because their body is already parsed.
 *
 * The wrapper's name matters: Nest does not register its global JSON parser
 * when a middleware named "jsonParser" (body-parser's name) is already
 * mounted, which would leave every other route without one.
 */
export function mcpJsonBody(): RequestHandler {
  const parse = json({ limit: MCP_BODY_LIMIT });
  return function mcpJsonBody(req, res, next) {
    parse(req, res, next);
  };
}
