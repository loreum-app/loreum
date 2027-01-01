/**
 * `code` in the body of a 409 that means only that another change to the world
 * was running. Nothing was saved, and the same request can be sent again. A
 * 409 without it is about what the request asks for.
 */
export const WORLD_BUSY = "WORLD_BUSY";
