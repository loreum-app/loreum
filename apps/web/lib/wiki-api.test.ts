import { afterEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "./api";
import { wikiGet, wikiGetForVisitor } from "./wiki-api";

const requestHeaders = vi.hoisted(() => ({ current: new Headers() }));
vi.mock("next/headers", () => ({
  headers: async () => requestHeaders.current,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  requestHeaders.current = new Headers();
});

function stubFetch() {
  const fetch = vi.fn(async () => Response.json({ name: "Star Wars" }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("wikiGet", () => {
  it("tags a world's request with the world, so a change to the world can drop it from the cache", async () => {
    const fetch = stubFetch();

    await wikiGet("/worlds/star-wars/timeline");

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/worlds/star-wars/timeline`, {
      headers: {},
      next: { revalidate: 60, tags: ["world:star-wars"] },
    });
  });

  it("reads from the API's internal address as the web server, without naming the visitor", async () => {
    vi.stubEnv("API_INTERNAL_URL", "http://127.0.0.1:3021/v1");
    vi.stubEnv("API_INTERNAL_SECRET", "internal-secret");
    requestHeaders.current = new Headers({ "cf-connecting-ip": "203.0.113.7" });
    const fetch = stubFetch();

    await wikiGet("/worlds/star-wars/timeline");

    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:3021/v1/worlds/star-wars/timeline",
      {
        headers: { "Loreum-Internal-Secret": "internal-secret" },
        next: { revalidate: 60, tags: ["world:star-wars"] },
      },
    );
  });
});

describe("wikiGetForVisitor", () => {
  it("reads from the API's internal address and forwards the visitor Cloudflare names", async () => {
    vi.stubEnv("API_INTERNAL_URL", "http://127.0.0.1:3021/v1");
    vi.stubEnv("API_INTERNAL_SECRET", "internal-secret");
    requestHeaders.current = new Headers({
      "cf-connecting-ip": "203.0.113.7",
      "x-forwarded-for": "198.51.100.66",
      "x-real-ip": "198.51.100.67",
    });
    const fetch = stubFetch();

    await wikiGetForVisitor("/worlds/star-wars/entities?type=CHARACTER");

    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:3021/v1/worlds/star-wars/entities?type=CHARACTER",
      { headers: { "X-Forwarded-For": "203.0.113.7" }, cache: "no-store" },
    );
  });

  it("forwards no address when the request has no CF-Connecting-IP, whatever forwarding headers the client sent", async () => {
    requestHeaders.current = new Headers({
      "x-forwarded-for": "198.51.100.66",
      forwarded: "for=198.51.100.66",
    });
    const fetch = stubFetch();

    await wikiGetForVisitor("/worlds/star-wars/entities");

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/worlds/star-wars/entities`, {
      headers: {},
      cache: "no-store",
    });
  });

  it("forwards no address when CF-Connecting-IP is not an IP address", async () => {
    requestHeaders.current = new Headers({
      "cf-connecting-ip": "203.0.113.7, 198.51.100.66",
    });
    const fetch = stubFetch();

    await wikiGetForVisitor("/worlds/star-wars/entities");

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/worlds/star-wars/entities`, {
      headers: {},
      cache: "no-store",
    });
  });
});
