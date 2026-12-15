import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as revalidate } from "@/app/api/wiki-revalidate/route";
import { API_URL } from "./api";
import { wikiGet } from "./wiki-api";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "cf-connecting-ip": "203.0.113.7" }),
}));

// Next's data cache, reduced to what wikiGet and the revalidation route rely
// on: one stored answer per key with its tags, filled by the first caller to
// miss, never filled by a call that throws, and emptied by tag.
const dataCache = vi.hoisted(() => ({
  entries: new Map<string, { value: unknown; tags: string[] }>(),
}));
vi.mock("next/cache", () => ({
  unstable_cache:
    (
      read: () => Promise<unknown>,
      keyParts: string[],
      options: { tags?: string[] },
    ) =>
    async () => {
      const key = JSON.stringify(keyParts);
      const hit = dataCache.entries.get(key);
      if (hit) return hit.value;
      const value = await read();
      dataCache.entries.set(key, { value, tags: options.tags ?? [] });
      return value;
    },
  revalidateTag: (tag: string) => {
    for (const [key, entry] of dataCache.entries) {
      if (entry.tags.includes(tag)) dataCache.entries.delete(key);
    }
  },
}));

/** A fake API holding one version of the world; `version` changes it. */
const api = { version: 1, calls: [] as string[] };

beforeEach(() => {
  vi.stubEnv("WIKI_REVALIDATE_SECRET", "s3cret");
  api.version = 1;
  api.calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = url.slice(API_URL.length);
      api.calls.push(path);
      if (path.includes("made-up")) return new Response(null, { status: 404 });
      return Response.json(answerFor(path));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  dataCache.entries.clear();
});

/** The API's answer for a path, naming its canonical slug as the API does. */
function answerFor(path: string): unknown {
  const pathname = path.split("?")[0]!;
  const segments = pathname.split("/").filter(Boolean);
  const last = decodeURIComponent(segments[segments.length - 1]!);
  if (segments[0] === "creators") return { handle: last, v: api.version };
  const single =
    segments.length === 2 ||
    (segments.length === 4 &&
      ["entities", "lore", "plotlines", "works"].includes(segments[2]!));
  return single ? { slug: last, v: api.version } : { v: api.version };
}

const changeWorld = async () => {
  api.version = 2;
  const response = await revalidate(
    new Request("http://localhost/api/wiki-revalidate", {
      method: "POST",
      headers: { authorization: "Bearer s3cret" },
      body: JSON.stringify({ slug: "star-wars" }),
    }),
  );
  expect(response.status).toBe(204);
};

describe("wiki data after a world changes", () => {
  it.each([
    ["the world overview", "/worlds/star-wars"],
    ["an entity page", "/worlds/star-wars/entities/luke-skywalker"],
    ["the entity list", "/worlds/star-wars/entities"],
    ["the lore list", "/worlds/star-wars/lore"],
    ["lore categories", "/worlds/star-wars/lore-categories"],
    ["a lore page", "/worlds/star-wars/lore/the-force"],
    ["the timeline", "/worlds/star-wars/timeline"],
    ["the eras", "/worlds/star-wars/eras"],
    ["the storyboard", "/worlds/star-wars/storyboard"],
    ["a plotline page", "/worlds/star-wars/plotlines/clone-wars"],
    ["a work page", "/worlds/star-wars/works/a-new-hope"],
    ["the relationship map", "/worlds/star-wars/galaxy"],
    ["the relationship list", "/worlds/star-wars/relationships"],
    ["the search index", "/worlds/star-wars/search-index"],
    [
      "reference lookups",
      "/worlds/star-wars/references/resolve?target=Han%20Solo",
    ],
  ])(
    "shows the change to %s on the next read once the world is revalidated",
    async (_kind, path) => {
      const before = await wikiGet(path);
      const cachedBefore = await wikiGet(path);
      await changeWorld();
      const after = await wikiGet(path);

      expect([before, cachedBefore, after]).toEqual([
        expect.objectContaining({ v: 1 }),
        expect.objectContaining({ v: 1 }),
        expect.objectContaining({ v: 2 }),
      ]);
      expect(api.calls).toEqual([path, path]);
    },
  );

  it("reads again once a cached answer is two minutes old, even if no revalidation arrives and the cache still holds it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const path = "/worlds/star-wars/timeline";
      const before = await wikiGet(path);
      api.version = 2;
      vi.advanceTimersByTime(119_000);
      const stillCached = await wikiGet(path);
      vi.advanceTimersByTime(2_000);
      const after = await wikiGet(path);

      expect([before, stillCached, after]).toEqual([
        { v: 1 },
        { v: 1 },
        { v: 2 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not cache a filtered entity list, so a change shows at once", async () => {
    const path = "/worlds/star-wars/entities?type=CHARACTER";

    const before = await wikiGet(path);
    api.version = 2;
    const after = await wikiGet(path);

    expect([before, after]).toEqual([{ v: 1 }, { v: 2 }]);
    expect(dataCache.entries.size).toBe(0);
  });
});

describe("what the shared wiki cache holds", () => {
  it("caches nothing for made-up slugs, filters, or worlds, however many a visitor asks for", async () => {
    const paths = Array.from({ length: 50 }, (_, i) => [
      `/worlds/star-wars/entities/made-up-${i}`,
      `/worlds/star-wars/lore/made-up-${i}`,
      `/worlds/made-up-${i}`,
      `/worlds/made-up-${i}/timeline`,
      `/worlds/star-wars/entities?type=MADE_UP_${i}`,
      `/creators/made-up-${i}`,
    ]).flat();

    for (const path of paths) await wikiGet(path);

    expect([...dataCache.entries.keys()]).toEqual([]);
  });

  it("does not cache a not-found answer", async () => {
    const path = "/worlds/star-wars/entities/made-up";

    const answers = [await wikiGet(path), await wikiGet(path)];

    expect(answers).toEqual([null, null]);
    expect(api.calls).toEqual([path, path]);
    expect(dataCache.entries.size).toBe(0);
  });

  it("does not cache an answer reached through a slug other than the record's own", async () => {
    vi.mocked(fetch).mockImplementation(async () =>
      Response.json({ slug: "anakin-skywalker" }),
    );

    await wikiGet("/worlds/star-wars/entities/darth-vader");
    await wikiGet("/worlds/star-wars/entities/Anakin-Skywalker");

    expect([...dataCache.entries.keys()]).toEqual([]);
  });

  it("refuses a path longer than any real one without asking the API", async () => {
    const answer = await wikiGet(
      `/worlds/star-wars/entities/${"a".repeat(300)}`,
    );

    expect(answer).toBeNull();
    expect(api.calls).toEqual([]);
  });
});
