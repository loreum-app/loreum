import { timingSafeEqual } from "node:crypto";
import { revalidateTag } from "next/cache";
import { worldCacheTag } from "@/lib/wiki-api";

/**
 * The API calls this after a world changes, so the public wiki shows the
 * change on the next visit instead of after WIKI_REVALIDATE_SECONDS. It
 * accepts only requests that carry WIKI_REVALIDATE_SECRET, which the API and
 * the web app share; without the secret configured it answers 404.
 */
export async function POST(request: Request) {
  const secret = process.env.WIKI_REVALIDATE_SECRET;
  if (!secret) return new Response(null, { status: 404 });
  if (!authorized(request.headers.get("authorization"), secret)) {
    return new Response(null, { status: 401 });
  }

  let slug: unknown;
  try {
    ({ slug } = (await request.json()) as { slug?: unknown });
  } catch {
    return Response.json({ error: "body must be JSON" }, { status: 400 });
  }
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 200) {
    return Response.json({ error: "slug is required" }, { status: 400 });
  }

  // expire: 0 so the next visit renders fresh data instead of serving the
  // stale page once while it rebuilds.
  revalidateTag(worldCacheTag(slug), { expire: 0 });
  return new Response(null, { status: 204 });
}

function authorized(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
