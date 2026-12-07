import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import WorldLayout from "./layout";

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
}));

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
});
