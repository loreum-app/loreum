import { afterEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "./api";
import { wikiGet } from "./wiki-api";

const request = vi.hoisted(() => ({
  headers: new Headers() as Headers | null,
}));
vi.mock("next/headers", () => ({
  headers: async () => {
    if (!request.headers) throw new Error("headers() outside a request");
    return request.headers;
  },
}));

// Next's data cache, reduced to what wikiGet relies on: one stored answer
// per key, shared by every caller, filled by the first caller to miss.
const dataCache = vi.hoisted(() => ({
  entries: new Map<string, unknown>(),
  options: [] as unknown[],
}));
vi.mock("next/cache", () => ({
  unstable_cache:
    (read: () => Promise<unknown>, keyParts: string[], options: unknown) =>
    async () => {
      dataCache.options.push(options);
      const key = JSON.stringify(keyParts);
      if (!dataCache.entries.has(key)) dataCache.entries.set(key, await read());
      return dataCache.entries.get(key);
    },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  request.headers = new Headers();
  dataCache.entries.clear();
  dataCache.options = [];
});

function stubFetch() {
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => Response.json({ name: "Star Wars" }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("wikiGet", () => {
  it("reads from the API's internal address and forwards only the visitor Cloudflare names", async () => {
    vi.stubEnv("API_INTERNAL_URL", "http://127.0.0.1:3021/v1");
    vi.stubEnv("API_INTERNAL_SECRET", "internal-secret");
    request.headers = new Headers({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "198.51.100.66",
      "x-real-ip": "198.51.100.67",
    });
    const fetch = stubFetch();

    const world = await wikiGet("/worlds/star-wars");

    expect(world).toEqual({ name: "Star Wars" });
    expect(fetch.mock.calls).toEqual([
      [
        "http://127.0.0.1:3021/v1/worlds/star-wars",
        { headers: { "X-Forwarded-For": "203.0.113.7" }, cache: "no-store" },
      ],
    ]);
  });

  it("falls back to the public API address when no internal address is set", async () => {
    request.headers = new Headers({ "cf-connecting-ip": "203.0.113.7" });
    const fetch = stubFetch();

    await wikiGet("/worlds/star-wars");

    expect(fetch.mock.calls[0]?.[0]).toBe(`${API_URL}/worlds/star-wars`);
  });

  it("forwards no address when the request has no CF-Connecting-IP, whatever forwarding headers the client sent", async () => {
    request.headers = new Headers({
      "x-forwarded-for": "198.51.100.66",
      forwarded: "for=198.51.100.66",
    });
    const fetch = stubFetch();

    await wikiGet("/worlds/star-wars");

    expect(fetch.mock.calls).toEqual([
      [`${API_URL}/worlds/star-wars`, { headers: {}, cache: "no-store" }],
    ]);
  });

  it("forwards no address when CF-Connecting-IP is not one IP address", async () => {
    request.headers = new Headers({
      "cf-connecting-ip": "203.0.113.7, 198.51.100.66",
    });
    const fetch = stubFetch();

    await wikiGet("/worlds/star-wars");

    expect(fetch.mock.calls).toEqual([
      [`${API_URL}/worlds/star-wars`, { headers: {}, cache: "no-store" }],
    ]);
  });

  it("shares a cached answer between visitors, read on behalf of the visitor who found it missing", async () => {
    const fetch = stubFetch();

    request.headers = new Headers({ "cf-connecting-ip": "203.0.113.7" });
    const first = await wikiGet("/worlds/star-wars/timeline");
    request.headers = new Headers({ "cf-connecting-ip": "203.0.113.8" });
    const second = await wikiGet("/worlds/star-wars/timeline");

    expect([first, second]).toEqual([
      { name: "Star Wars" },
      { name: "Star Wars" },
    ]);
    expect(fetch.mock.calls).toEqual([
      [
        `${API_URL}/worlds/star-wars/timeline`,
        { headers: { "X-Forwarded-For": "203.0.113.7" }, cache: "no-store" },
      ],
    ]);
  });

  it("tags a world's data with the world, so a change to the world can drop it from the cache", async () => {
    stubFetch();

    await wikiGet("/worlds/star-wars/timeline");

    expect(dataCache.options).toEqual([
      { revalidate: 60, tags: ["world:star-wars"] },
    ]);
  });

  it("caches a missing world as missing", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetch);

    const answers = [
      await wikiGet("/worlds/nowhere"),
      await wikiGet("/worlds/nowhere"),
    ];

    expect(answers).toEqual([null, null]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("throws on a refusal, naming the status and path, without caching it", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", fetch);

    await expect(wikiGet("/worlds/star-wars")).rejects.toThrow(
      "Public wiki API returned 429 for /worlds/star-wars",
    );
    expect(dataCache.entries.size).toBe(0);
  });

  it("refuses to read outside a visitor's request", async () => {
    request.headers = null;
    const fetch = stubFetch();

    await expect(wikiGet("/worlds/star-wars")).rejects.toThrow(
      "headers() outside a request",
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
