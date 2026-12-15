import { SetMetadata } from "@nestjs/common";

export const SESSION_ONLY = "loreum:session-only";

/**
 * Marks a route on an ApiKeyAuthGuard controller that only a signed-in
 * session may call, such as one that cannot be undone. ApiKeyAuthGuard
 * refuses API keys there with 403, whatever their permissions.
 */
export const SessionOnly = () => SetMetadata(SESSION_ONLY, true);
