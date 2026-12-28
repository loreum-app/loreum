import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as revalidate } from "@/app/api/wiki-revalidate/route";
import { API_URL } from "./api";
import { wikiGet } from "./wiki-api";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "cf-connecting-ip": "203.0.113.7" }),
}));

// Next's data cache, reduced to what wikiGet and the revalidation route rely
// on: one stored answer per key with its tags, filled by the first caller to
// miss and never by a call that throws, and emptied by tag. Like Next, an
// entry older than its revalidate time is returned while it is read again
// in the background, and a failed background read is logged and leaves the
// entry as it was.
const dataCache = vi.hoisted(() => ({
  entries: new Map<
    string,
    { value: unknown; tags: string[]; storedAt: number }
  >(),
  refreshes: [] as Promise<unknown>[],
}));
vi.mock("next/cache", () => ({
  unstable_cache:
    (
      read: () => Promise<unknown>,
      keyParts: string[],
      options: { tags?: string[]; revalidate?: number },
    ) =>
    async () => {
      const key = JSON.stringify(keyParts);
      const tags = options.tags ?? [];
      const store = (value: unknown) =>
        dataCache.entries.set(key, { value, tags, storedAt: Date.now() });
      const hit = dataCache.entries.get(key);
      if (hit) {
        const age = Date.now() - hit.storedAt;
        if (options.revalidate && age > options.revalidate * 1000) {
          dataCache.refreshes.push(
            read().then(store, (error) =>
              console.error(`revalidating cache with key: ${key}`, error),
            ),
          );
        }
        return hit.value;
      }
      const value = await read();
      store(value);
      return value;
    },
  revalidateTag: (tag: string) => {
    for (const [key, entry] of dataCache.entries) {
      if (entry.tags.includes(tag)) dataCache.entries.delete(key);
    }
  },
}));

/** A fake API holding one version of the world; `version` changes it. */
const api = {
  version: 1,
  calls: [] as string[],
  gone: new Set<string>(),
  failNext: 0,
};

beforeEach(() => {
  vi.stubEnv("WIKI_REVALIDATE_SECRET", "s3cret");
  api.version = 1;
  api.calls = [];
  api.gone = new Set();
  api.failNext = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = url.slice(API_URL.length);
      api.calls.push(path);
      if (api.failNext > 0) {
        api.failNext--;
        return new Response(null, { status: 503 });
      }
      if (path.includes("made-up") || api.gone.has(path)) {
        return new Response(null, { status: 404 });
      }
      return Response.json(answerFor(path));
    }),
  );
});

afterEach(async () => {
  await Promise.all(dataCache.refreshes);
  dataCache.refreshes = [];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  dataCache.entries.clear();
});

/** The API's answer for a path, naming its canonical slug as the API does. */
function answerFor(path: string): unknown {
  const pathname = path.split("?")[0]!;
  const segments = pathname.split("/").filter(Boolean);
  const last = decodeURIComponent(segments[segments.length - 1]!);
  if (segments[0] === "creators") return { handle: last, v: api.version };
  if (segments.length === 2) {
    return {
      slug: last,
      v: api.version,
      types: [
        { type: "CHARACTER", itemTypeSlug: null },
        { type: "ITEM", itemTypeSlug: "droids" },
      ],
    };
  }
  const single =
    segments.length === 4 &&
    ["entities", "lore", "plotlines", "works"].includes(segments[2]!);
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

const cachedPaths = () =>
  [...dataCache.entries.keys()].map((key) => JSON.parse(key)[1] as string);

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
    ["the family tree", "/worlds/star-wars/family-tree"],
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

  it("shows a change to a filtered entity list once the world is revalidated", async () => {
    const path = "/worlds/star-wars/entities?type=CHARACTER";

    const before = await wikiGet(path);
    await changeWorld();
    const after = await wikiGet(path);

    expect([before, after]).toEqual([{ v: 1 }, { v: 2 }]);
  });

  it("reads again once a cached answer is two minutes old, even if the background refresh failed and the cache still holds it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const path = "/worlds/star-wars/timeline";
    const before = await wikiGet(path);
    api.version = 2;
    api.failNext = 1;
    vi.advanceTimersByTime(61_000);
    const staleWhileRefreshFails = await wikiGet(path);
    await Promise.all(dataCache.refreshes);
    vi.advanceTimersByTime(60_000);
    const after = await wikiGet(path);

    expect([before, staleWhileRefreshFails, after]).toEqual([
      { v: 1 },
      { v: 1 },
      { v: 2 },
    ]);
  });

  it("stops showing a deleted record after its background refresh, without logging an error", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const path = "/worlds/star-wars/entities/luke-skywalker";
    await wikiGet(path);
    api.gone.add(path);
    vi.advanceTimersByTime(61_000);
    await wikiGet(path);
    await Promise.all(dataCache.refreshes);
    const after = await wikiGet(path);

    expect(after).toBeNull();
    expect(errors).not.toHaveBeenCalled();
  });

  it("serves a deleted record again once it is restored and the world is revalidated", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const path = "/worlds/star-wars/entities/luke-skywalker";
    const cached = await wikiGet(path);
    api.gone.add(path);
    vi.advanceTimersByTime(61_000);
    await wikiGet(path);
    await Promise.all(dataCache.refreshes);
    const deleted = await wikiGet(path);
    api.gone.delete(path);
    await changeWorld();
    const restored = await wikiGet(path);

    expect([cached, deleted, restored]).toEqual([
      { slug: "luke-skywalker", v: 1 },
      null,
      { slug: "luke-skywalker", v: 2 },
    ]);
    expect(cachedPaths()).toEqual([path]);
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
      `/worlds/star-wars/entities?type=CHARACTER&itemType=made-up-${i}`,
      `/creators/made-up-${i}`,
    ]).flat();

    for (const path of paths) await wikiGet(path);

    // The real world's overview, read to check the filters against.
    expect(cachedPaths()).toEqual(["/worlds/star-wars"]);
  });

  it("caches the unfiltered entity list when it is asked for with an empty query", async () => {
    await wikiGet("/worlds/star-wars/entities?");
    await wikiGet("/worlds/star-wars/entities?");

    expect(api.calls).toEqual(["/worlds/star-wars/entities"]);
  });

  it("caches a filtered entity list for a type the world has", async () => {
    await wikiGet("/worlds/star-wars/entities?type=CHARACTER");
    await wikiGet("/worlds/star-wars/entities?type=CHARACTER");
    await wikiGet("/worlds/star-wars/entities?type=ITEM&itemType=droids");
    await wikiGet("/worlds/star-wars/entities?type=ITEM&itemType=droids");

    expect(api.calls).toEqual([
      "/worlds/star-wars",
      "/worlds/star-wars/entities?type=CHARACTER",
      "/worlds/star-wars/entities?type=ITEM&itemType=droids",
    ]);
  });

  it("reads a filter the world does not have, or a reordered or repeated one, without caching it", async () => {
    const paths = [
      "/worlds/star-wars/entities?type=LOCATION",
      "/worlds/star-wars/entities?itemType=droids&type=ITEM",
      "/worlds/star-wars/entities?type=CHARACTER&type=CHARACTER",
      "/worlds/star-wars/entities?type=CHARACTER&sort=name",
    ];

    for (const path of paths) await wikiGet(path);

    expect(api.calls).toEqual(["/worlds/star-wars", ...paths]);
    expect(cachedPaths()).toEqual(["/worlds/star-wars"]);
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

    expect(cachedPaths()).toEqual([]);
  });

  it("reads and caches a page whose slug is long, as a long lore title gives", async () => {
    const slug = "the-".repeat(150) + "end";
    const path = `/worlds/star-wars/lore/${slug}`;

    const answer = await wikiGet(path);

    expect(answer).toEqual({ slug, v: 1 });
    expect(cachedPaths()).toEqual([path]);
  });

  it("answers an address too long for the API to accept as not found, without asking it", async () => {
    const answer = await wikiGet(
      `/worlds/star-wars/entities/${"a".repeat(20_000)}`,
    );

    expect(answer).toBeNull();
    expect(api.calls).toEqual([]);
  });
});
