import { SetMetadata } from "@nestjs/common";

export const READ_ROUTE = "loreum:read-route";

/**
 * Marks a route that uses a write method (POST) but changes nothing, such
 * as one that takes a list too long for a query string, so a READ_ONLY API
 * key may call it (see ApiKeyAuthGuard). Project scoping still applies.
 */
export const ReadRoute = () => SetMetadata(READ_ROUTE, true);
