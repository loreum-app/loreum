/**
 * Response header of a downloaded sheet: the version of the texts it was made
 * from. A mark with this version is refused when they have changed since. The
 * web app reads it cross-origin, so CORS exposes it (see common/cors.ts).
 */
export const SHEET_VERSION_HEADER = "Loreum-Sheet-Version";

/**
 * The same for the texts alone, whatever was marked of them. The web app
 * compares it with a file that holds every text.
 */
export const SHEET_TEXTS_HEADER = "Loreum-Sheet-Texts";
