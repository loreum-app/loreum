import { VIEW_AS_HEADER, VIEW_AS_AT_HEADER } from "@loreum/types";
import { viewAsAtEventId, viewAsMemberId } from "@/lib/view-as";

export const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3021/v1";

/** API origin without the /v1 prefix (OAuth discovery documents live at the root). */
export const API_ORIGIN = API_URL.replace(/\/v1\/?$/, "");

/**
 * Per-project Streamable HTTP MCP endpoint. This is the URL users paste into
 * claude.ai, Claude Code, Cursor, etc. It doubles as the OAuth resource
 * identifier, so tokens for one world never work against another. The slug is
 * percent-encoded, as the API writes the URL, so a slug in another script
 * ("фортуна") gives the same address the API names in its OAuth metadata.
 */
export function mcpUrlForProject(projectSlug: string): string {
  return `${API_URL}/mcp/${encodeURIComponent(projectSlug)}`;
}

function getCsrfToken(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const match = document.cookie
    .split("; ")
    .find((c) => c.startsWith("csrf_token="));
  return match?.split("=").slice(1).join("=");
}

export class ApiError extends Error {
  status: number;
  body: unknown;
  /** How long the API asks to wait before another try, if it says so. */
  retryAfterSeconds: number | null;
  constructor(
    status: number,
    body: unknown,
    message: string,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await requestAndAnnounce(path, options);
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

/**
 * Like `api`, for a caller that can do without the answer. Once the API says
 * that the request succeeded, an answer that can't be read is no failure, and
 * the caller gets undefined.
 */
export async function send<T>(
  path: string,
  options?: RequestInit,
): Promise<T | undefined> {
  const res = await requestAndAnnounce(path, options);
  try {
    return (await res.json()) as T;
  } catch {
    return undefined;
  }
}

/**
 * Saves a file the API sends under `filename`. It is saved only once the
 * whole file has arrived, so a download that is cut off throws and leaves
 * no broken file behind. Returns the headers of the response.
 */
export async function downloadFile(
  path: string,
  filename: string,
  options?: RequestInit,
): Promise<Headers> {
  const res = await request(path, options);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
  return res.headers;
}

/**
 * Like `api`, and also returns the history entry the write recorded, from the
 * Loreum-History-Entry header, so the change can be undone with
 * POST /projects/:slug/history/:id/undo. Null when the API names none.
 */
export async function apiWithHistoryEntry<T>(
  path: string,
  options?: RequestInit,
): Promise<{ data: T; historyEntryId: string | null }> {
  const res = await requestAndAnnounce(path, options);
  const historyEntryId = res.headers.get("Loreum-History-Entry");
  const data =
    res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  return { data, historyEntryId };
}

type WorldWriteListener = (projectSlug: string, path: string) => void;
const worldWriteListeners = new Set<WorldWriteListener>();

/**
 * Calls `listener` with the world's slug and the request's path after every successful request that
 * may change a world (any method but GET or HEAD on /projects/<slug>/...).
 * Returns a function that stops it.
 */
export function onWorldWrite(listener: WorldWriteListener): () => void {
  worldWriteListeners.add(listener);
  return () => {
    worldWriteListeners.delete(listener);
  };
}

const worldRefusalListeners = new Set<() => void>();

/**
 * Calls `listener` after the API refused a change to a world with 403 or 404,
 * which can mean that the person's access to it ended. Returns a function that
 * stops it.
 */
export function onWorldRefusal(listener: () => void): () => void {
  worldRefusalListeners.add(listener);
  return () => {
    worldRefusalListeners.delete(listener);
  };
}

/** The world a /projects/<slug>/... path is about, or null for any other path. */
function worldSlugOf(path: string): string | null {
  const match = /^\/projects\/([^/?#]+)/.exec(path);
  return match ? decodeURIComponent(match[1]!) : null;
}

/**
 * Tickets for the co-editing socket are for this tab's own connection: they
 * change nothing in the world, and an author who views it as a player still
 * connects as the author.
 */
function isAboutConnection(path: string): boolean {
  return /^\/projects\/[^/?#]+\/collab\//.test(path);
}

function announceWorldWrite(path: string, method = "GET") {
  if (method === "GET" || method === "HEAD" || isAboutConnection(path)) return;
  const projectSlug = worldSlugOf(path);
  if (projectSlug === null) return;
  worldWriteListeners.forEach((listener) => listener(projectSlug, path));
}

/**
 * The view-as headers for a request about a world the author is viewing as a
 * player (see lib/view-as), or none.
 */
function viewAsHeaders(path: string): Record<string, string> {
  const projectSlug = worldSlugOf(path);
  const memberId = projectSlug === null ? null : viewAsMemberId(projectSlug);
  if (projectSlug === null || memberId === null || isAboutConnection(path))
    return {};
  const eventId = viewAsAtEventId(projectSlug);
  return {
    [VIEW_AS_HEADER]: memberId,
    ...(eventId !== null && { [VIEW_AS_AT_HEADER]: eventId }),
  };
}

/** Sends a request, and tells the listeners of one that may change a world. */
async function requestAndAnnounce(
  path: string,
  options?: RequestInit,
): Promise<Response> {
  const method = options?.method?.toUpperCase() ?? "GET";
  try {
    const res = await request(path, options);
    announceWorldWrite(path, method);
    return res;
  } catch (error) {
    if (
      method !== "GET" &&
      worldSlugOf(path) !== null &&
      error instanceof ApiError &&
      (error.status === 403 || error.status === 404)
    )
      worldRefusalListeners.forEach((listener) => listener());
    throw error;
  }
}

/** Sends a request with the session's CSRF token; throws ApiError unless it succeeds. */
async function request(path: string, options?: RequestInit): Promise<Response> {
  const csrfToken = getCsrfToken();
  // A FormData body needs the browser's multipart Content-Type, which carries
  // the boundary, so none is set for it.
  const isForm =
    typeof FormData !== "undefined" && options?.body instanceof FormData;

  const res = await fetch(`${API_URL}${path}`, {
    credentials: "include",
    ...options,
    headers: {
      ...(!isForm && { "Content-Type": "application/json" }),
      ...(csrfToken && { "x-csrf-token": csrfToken }),
      ...viewAsHeaders(path),
      ...options?.headers,
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let body: unknown = text;
    let message = text || `API error ${res.status}`;
    try {
      body = JSON.parse(text);
      const b = body as {
        message?: string | string[];
        error_description?: string;
      };
      const m = b.error_description ?? b.message;
      if (m) message = Array.isArray(m) ? m.join("; ") : m;
    } catch {
      /* not JSON */
    }
    const retryAfter = Number(res.headers.get("Retry-After") ?? NaN);
    throw new ApiError(
      res.status,
      body,
      message,
      Number.isFinite(retryAfter) ? retryAfter : null,
    );
  }
  return res;
}
