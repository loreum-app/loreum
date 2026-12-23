/**
 * The longest Markdown body, in UTF-16 code units, the API accepts for a lore
 * article or a scene's manuscript, through REST and MCP alike.
 *
 * 100,000 characters is about 16,000 English words, over twice a long novel
 * chapter. It matches MCP's earlier per-write manuscript cap. JSON_BODY_LIMIT
 * leaves room for several such texts in one request. Bodies already stored
 * above it can still be read, and saved again once shortened.
 */
export const PROSE_MAX = 100_000;
