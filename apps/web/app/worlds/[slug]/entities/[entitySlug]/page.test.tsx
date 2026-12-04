import { describe, expect, it, vi } from "vitest";
import { permanentRedirect, redirect } from "next/navigation";
import { wikiGet } from "@/lib/wiki-api";
import EntityArticlePage from "./page";

vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("not found");
  }),
  // A temporary redirect: undoing a rename can swap which entity a slug
  // leads to, and browsers keep permanent redirects.
  redirect: vi.fn((url: string) => {
    throw new Error(`redirected to ${url}`);
  }),
  permanentRedirect: vi.fn((url: string) => {
    throw new Error(`permanently redirected to ${url}`);
  }),
}));

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
}));

describe("Wiki entity article", () => {
  it("redirects another address of an entity to its current one temporarily, since the address can lead elsewhere later", async () => {
    // The API answers for an old slug with the entity, which has a new slug.
    vi.mocked(wikiGet).mockImplementation(async (path: string) => {
      if (path === "/worlds/star-wars") return { name: "Star Wars", types: [] };
      if (path === "/worlds/star-wars/entities/darth-vader") {
        return { name: "Anakin Skywalker", slug: "anakin-skywalker" };
      }
      throw new Error(`unexpected request ${path}`);
    });

    await expect(
      EntityArticlePage({
        params: Promise.resolve({
          slug: "star-wars",
          entitySlug: "darth-vader",
        }),
      }),
    ).rejects.toThrow(
      /^redirected to \/worlds\/star-wars\/entities\/anakin-skywalker$/,
    );
    expect(redirect).toHaveBeenCalledTimes(1);
    expect(permanentRedirect).not.toHaveBeenCalled();
  });

  it("percent-encodes a slug in another script when it redirects", async () => {
    vi.mocked(redirect).mockClear();
    vi.mocked(wikiGet).mockImplementation(async (path: string) => {
      if (path === "/worlds/star-wars") return { name: "Star Wars", types: [] };
      if (path === "/worlds/star-wars/entities/fortuna") {
        return { name: "Фортуна", slug: "фортуна" };
      }
      throw new Error(`unexpected request ${path}`);
    });

    await expect(
      EntityArticlePage({
        params: Promise.resolve({ slug: "star-wars", entitySlug: "fortuna" }),
      }),
    ).rejects.toThrow(
      "redirected to /worlds/star-wars/entities/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0",
    );
  });
});
