import { afterEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "./api";
import { wikiGet } from "./wiki-api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("wikiGet", () => {
  it("tags a world's request with the world, so a change to the world can drop it from the cache", async () => {
    const fetch = vi.fn(async () => Response.json({ name: "Star Wars" }));
    vi.stubGlobal("fetch", fetch);

    await wikiGet("/worlds/star-wars/timeline");

    expect(fetch).toHaveBeenCalledWith(`${API_URL}/worlds/star-wars/timeline`, {
      next: { revalidate: 60, tags: ["world:star-wars"] },
    });
  });
});
