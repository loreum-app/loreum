import { API_ORIGIN, API_URL } from "@/lib/api";

// Docs show the hosted URL even when the site runs against a local API, so
// copied examples work for readers; self-hosters see their own origin below.
export const PUBLIC_API = process.env.NEXT_PUBLIC_API_URL?.includes("localhost")
  ? "https://api.loreum.app/v1"
  : API_URL;

export const PUBLIC_ORIGIN = PUBLIC_API.replace(/\/v1\/?$/, "");
export const EXAMPLE_MCP_URL = `${PUBLIC_API}/mcp/your-world`;
export const LOCAL_MCP_URL = `${API_ORIGIN}/v1/mcp/<world>`;
