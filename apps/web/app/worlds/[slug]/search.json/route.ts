import { NextResponse } from "next/server";
import type { WikiSearchEntry } from "@loreum/types";
import { WIKI_REVALIDATE_SECONDS, wikiGet } from "@/lib/wiki-api";
import { decodeRouteParams } from "@/lib/route-params";

/**
 * Same-origin, cacheable copy of the world's search index. The browser loads
 * it once per world for search and link previews, without a cross-origin
 * request to the API.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = decodeRouteParams(await params);
  const index = await wikiGet<WikiSearchEntry[]>(
    `/worlds/${slug}/search-index`,
  );
  if (!index) {
    return NextResponse.json({ error: "World not found" }, { status: 404 });
  }
  return NextResponse.json(index, {
    headers: {
      "Cache-Control": `public, max-age=${WIKI_REVALIDATE_SECONDS}, stale-while-revalidate=600`,
    },
  });
}
