import { json, RequestHandler } from "express";
import type { McpCredentials } from "./mcp-auth.guard";

/** Where the MCP endpoints are mounted, with the global prefix. */
export const MCP_PATH = "/v1/mcp";

/**
 * Largest body of an authenticated MCP request. upload_image takes an image
 * of up to 8 MB as base64, which is a third larger, so the API's 100 kB JSON
 * default would refuse it before the tool could.
 */
export const MCP_BODY_LIMIT = "12mb";

/** Body limit for requests without a valid credential: Express's default. */
export const UNAUTHENTICATED_BODY_LIMIT = "100kb";

/** The JSON-RPC answer to a batch (array) body. */
const BATCH_REFUSED = {
  jsonrpc: "2.0",
  id: null,
  error: {
    code: -32600,
    message:
      "Batch requests are not supported. Send one JSON-RPC message per request.",
  },
};

/** The project slug in a path below MCP_PATH, as Express decodes it. */
function slugOf(path: string): string | undefined {
  const segment = /^\/([^/]+)\/?$/.exec(path)?.[1];
  if (segment === undefined) return undefined;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * JSON parsing for MCP requests. The credential is checked first, with the
 * same McpCredentials check the guard uses (the guard then reuses the
 * result), and only a request whose credential is valid for the URL gets
 * MCP_BODY_LIMIT. Any other request is parsed with the default limit, so a
 * caller without a credential cannot make the API read 12 MB: a larger body
 * is answered with 413, and a small one reaches the guard and gets its 401.
 * A JSON-RPC batch (an array body) is answered with 400.
 *
 * Mount it at MCP_PATH before the app initializes; Nest's global parser then
 * skips these requests because their body is already parsed. The returned
 * function's name matters: Nest does not register its global JSON parser
 * when a middleware named "jsonParser" (body-parser's name) is already
 * mounted, which would leave every other route without one.
 */
export function mcpJsonBody(credentials: McpCredentials): RequestHandler {
  const parseLarge = json({ limit: MCP_BODY_LIMIT });
  const parseSmall = json({ limit: UNAUTHENTICATED_BODY_LIMIT });
  return function mcpJsonBody(req, res, next) {
    credentials.check(req, slugOf(req.path)).then((result) => {
      const parse = result.ok ? parseLarge : parseSmall;
      parse(req, res, (error?: unknown) => {
        if (error) return next(error);
        // The MCP throttle counts HTTP requests, so a JSON-RPC batch of
        // thousands of tool calls would pass as one. Current MCP protocol
        // versions have no batches, so they are refused outright.
        if (Array.isArray(req.body)) {
          res.status(400).json(BATCH_REFUSED);
          return;
        }
        next();
      });
    }, next);
  };
}
