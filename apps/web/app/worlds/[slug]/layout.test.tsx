import { readdirSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import WorldLayout from "./layout";
import WikiArticleLayout from "./(article)/layout";

vi.mock("@/lib/wiki-api", () => ({
  wikiGet: async (path: string) =>
    path === "/worlds/фортуна"
      ? {
          name: "Фортуна",
          slug: "фортуна",
          theme: "fantasy",
          types: [],
          counts: {},
          credit: null,
        }
      : path === "/worlds/ashen"
        ? // Cached before themes were served, so it has no theme.
          {
            name: "Ashen",
            slug: "ashen",
            types: [],
            counts: {},
            credit: null,
          }
        : null,
}));

vi.mock("@/components/wiki/wiki-shell", () => ({
  WikiShell: ({ children }: { children: React.ReactNode }) => children,
  WikiArticleGrid: ({ children }: { children: React.ReactNode }) => (
    <div data-article-grid="">{children}</div>
  ),
}));

/** Every page file under this world's route folder, as paths relative to it. */
function wikiPageFiles(): string[] {
  return readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file === "page.tsx" || file.endsWith("/page.tsx"))
    .sort();
}

describe("the wiki's world layout", () => {
  it("renders the world's theme script before the page, with the decoded slug", async () => {
    const markup = renderToStaticMarkup(
      await WorldLayout({
        params: Promise.resolve({
          slug: "%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0",
        }),
        children: <p>wiki</p>,
      }),
    );
    expect(markup).toBe(
      '<script>window.__loreumTheme&&window.__loreumTheme.applyProjectTheme("fantasy","фортуна")</script><p>wiki</p>',
    );
  });

  it("renders a world whose cached overview has no theme in Loreum", async () => {
    const markup = renderToStaticMarkup(
      await WorldLayout({
        params: Promise.resolve({ slug: "ashen" }),
        children: <p>wiki</p>,
      }),
    );
    expect(markup).toBe(
      '<script>window.__loreumTheme&&window.__loreumTheme.applyProjectTheme("loreum","ashen")</script><p>wiki</p>',
    );
  });

  it("wraps article pages in the article grid", () => {
    const markup = renderToStaticMarkup(
      <WikiArticleLayout>
        <p>article</p>
      </WikiArticleLayout>,
    );
    expect(markup).toBe('<div data-article-grid=""><p>article</p></div>');
  });

  // The relationship map, the family tree, and a map fill the page below the
  // wiki header, so they are outside the article grid's route group.
  it("puts every wiki page except the relationship pages and maps in the article grid", () => {
    expect(wikiPageFiles()).toEqual([
      "(article)/entities/[entitySlug]/page.tsx",
      "(article)/entities/page.tsx",
      "(article)/lore/[loreSlug]/page.tsx",
      "(article)/lore/page.tsx",
      "(article)/maps/page.tsx",
      "(article)/page.tsx",
      "(article)/storyboard/page.tsx",
      "(article)/storyboard/plotlines/[plotlineSlug]/page.tsx",
      "(article)/storyboard/works/[workSlug]/page.tsx",
      "(article)/timeline/page.tsx",
      "maps/[mapSlug]/page.tsx",
      "relationships/family/page.tsx",
      "relationships/page.tsx",
    ]);
  });
});
