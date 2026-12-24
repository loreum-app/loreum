import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ReferenceResolutions, ReferenceTarget } from "@loreum/types";
import { API_URL } from "@/lib/api";
import { headingId, RichText } from "./rich-text";
import { SearchIndexProvider } from "./search-index";

// Rendered for a visitor's request, with Next's data cache passed through.
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({
  unstable_cache: (read: () => Promise<unknown>) => read,
}));

const target = (overrides: Partial<ReferenceTarget>): ReferenceTarget => ({
  model: "Entity",
  id: "e1",
  name: "Han Solo",
  slug: "han-solo",
  kind: "CHARACTER",
  itemTypeId: null,
  itemTypeSlug: null,
  itemTypeName: null,
  summary: null,
  imageUrl: null,
  imageCrop: null,
  ...overrides,
});

/** Answers the public resolve call; the API is the boundary under test. */
function mockResolve(resolutions: ReferenceResolutions) {
  const fetchMock = vi.fn(async () => Response.json(resolutions));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function renderRichText(text: string) {
  const element = await RichText({ children: text, worldSlug: "star-wars" });
  render(
    <SearchIndexProvider worldSlug="star-wars">{element}</SearchIndexProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("RichText", () => {
  it("links a reference to the entity it names", async () => {
    const fetchMock = mockResolve({
      "Han Solo": { status: "resolved", target: target({}) },
    });

    await renderRichText("Captained by [[Han Solo]].");

    expect(screen.getByRole("link", { name: "Han Solo" })).toHaveAttribute(
      "href",
      "/worlds/star-wars/entities/han-solo",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `${API_URL}/worlds/star-wars/references/resolve?target=Han%20Solo`,
      expect.anything(),
    );
  });

  it("shows a reference's label and links lore articles to their page", async () => {
    mockResolve({
      "The Force": {
        status: "resolved",
        target: target({
          model: "LoreArticle",
          id: "l1",
          name: "The Force",
          slug: "the-force",
          kind: "LORE",
        }),
      },
    });

    await renderRichText("Guided by [[The Force|the Force]].");

    expect(screen.getByRole("link", { name: "the Force" })).toHaveAttribute(
      "href",
      "/worlds/star-wars/lore/the-force",
    );
  });

  it("reads a reference that names nothing as its words, without a link", async () => {
    mockResolve({ Nobody: { status: "unresolved" } });

    await renderRichText("Met [[Nobody]] there.");

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Nobody")).toHaveAttribute(
      "title",
      'Nothing in this world is named "Nobody" yet.',
    );
  });

  it("links every reference of an article with 200 long non-Latin names", async () => {
    // 60 Cyrillic letters each: about 360 characters once percent-encoded,
    // 200 of them far past what one request line can carry.
    const names = Array.from(
      { length: 200 },
      (_, i) => `${"Звёздный разрушитель ".repeat(3).trim()} ${i}`,
    );
    const lookups: string[][] = [];
    const fetchMock = vi.fn(async (url: string) => {
      const targets = new URL(url).searchParams.getAll("target");
      lookups.push(targets);
      return Response.json(
        Object.fromEntries(
          targets.map((name) => [
            name,
            {
              status: "resolved",
              target: target({ name, slug: `ship-${name.split(" ").pop()}` }),
            },
          ]),
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    await renderRichText(names.map((name) => `[[${name}]]`).join(" "));

    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual(names.map((_, i) => `/worlds/star-wars/entities/ship-${i}`));
    expect(lookups.flat().sort()).toEqual([...names].sort());
    for (const [url] of fetchMock.mock.calls) {
      expect(url.slice(API_URL.length).length).toBeLessThanOrEqual(12_000);
    }
  });

  it("resolves 450 short references in lookups of at most 200 targets, asking for each once", async () => {
    const names = Array.from({ length: 450 }, (_, i) => `Ship ${i}`);
    const lookups: string[][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const targets = new URL(url).searchParams.getAll("target");
        lookups.push(targets);
        return Response.json(
          Object.fromEntries(
            targets.map((name) => [
              name,
              {
                status: "resolved",
                target: target({
                  name,
                  slug: name.toLowerCase().replace(" ", "-"),
                }),
              },
            ]),
          ),
        );
      }),
    );

    await renderRichText(names.map((name) => `[[${name}]]`).join(" "));

    expect(lookups.map((targets) => targets.length)).toEqual([200, 200, 50]);
    expect(lookups.flat()).toEqual([...names].sort());
    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual(names.map((_, i) => `/worlds/star-wars/entities/ship-${i}`));
  });

  it("skips the resolve call when the text has no references", async () => {
    const fetchMock = mockResolve({});

    await renderRichText("Plain text.");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads the 1600-pixel copy of an uploaded image written as image:<id>", async () => {
    mockResolve({});

    await renderRichText("The coast.\n\n![The harbour](image:cm1abc)");

    expect(screen.getByRole("img", { name: "The harbour" })).toHaveAttribute(
      "src",
      `${API_URL}/images/cm1abc?w=1600`,
    );
  });

  it.each([
    "https://example.com/guide",
    "HTTPS://example.com/guide",
    "//example.com/guide",
  ])(
    "tells search engines not to credit a link to another site: %s",
    async (href) => {
      await renderRichText(`[Guide](${href})`);
      const link = screen.getByRole("link", { name: "Guide" });
      expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
      expect(link).toHaveAttribute("target", "_blank");
    },
  );

  it("keeps an external image URL as written", async () => {
    mockResolve({});

    await renderRichText("![Map](https://example.com/map.png)");

    expect(screen.getByRole("img", { name: "Map" })).toHaveAttribute(
      "src",
      "https://example.com/map.png",
    );
  });
});

describe("headingId", () => {
  it("keeps the base letter of accented letters, so a heading's anchor matches its words", () => {
    expect(headingId("Padmé's Naboo")).toBe("padmes-naboo");
    expect(headingId("Ahch-Tö", "category")).toBe("category-ahch-to");
  });
});
