/**
 * The longest Markdown body, in UTF-16 code units, the API accepts for a lore
 * article or a scene's manuscript, through REST and MCP alike.
 *
 * 100,000 characters is about 16,000 English words, over twice a long novel
 * chapter. It matches MCP's earlier per-write manuscript cap, and the web app
 * could not save more anyway: the REST JSON body limit is 100 kB. Bodies
 * already stored above it can still be read, and saved again once shortened.
 */
export const PROSE_MAX = 100_000;
