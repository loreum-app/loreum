import type { NestExpressApplication } from "@nestjs/platform-express";

/**
 * The largest JSON body of a REST request. One save can hold several texts of
 * up to PROSE_MAX characters, such as an entity's description, backstory, and
 * notes with their secret sections, and a character takes up to three bytes.
 */
export const JSON_BODY_LIMIT = "2mb";

/**
 * Parses REST request bodies. Call it after mounting the parsers of the
 * routes that have their own (MCP and the Stripe webhook): this one skips a
 * request whose body is already parsed.
 */
export function useJsonBodies(app: NestExpressApplication): void {
  app.useBodyParser("json", { limit: JSON_BODY_LIMIT });
}
