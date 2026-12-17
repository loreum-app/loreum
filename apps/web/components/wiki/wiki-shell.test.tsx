import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WikiArticleGrid, WikiShell, type WikiShellWorld } from "./wiki-shell";

const route = vi.hoisted(() => ({
  pathname: "/worlds/star-wars/relationships",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

// Page sections watch the article with IntersectionObserver, which jsdom lacks.
vi.mock("@/components/page-sections", () => ({
  usePageSections: () => ({ sections: [], activeId: null }),
  SectionSwitcher: () => null,
  OnThisPage: () => null,
}));

vi.mock("./wiki-search", () => ({
  WikiSearch: ({ open }: { open: boolean }) =>
    open ? <div role="dialog" aria-label="Search the wiki" /> : null,
}));

const world: WikiShellWorld = {
  name: "Star Wars",
  slug: "star-wars",
  types: [],
  counts: {
    lore: 0,
    events: 0,
    eras: 0,
    relationships: 0,
    plotlines: 0,
    works: 0,
    maps: 0,
  },
  credit: null,
};

/** The sticky menu and search bar, the menu button's outermost container. */
function menuBar() {
  return screen
    .getByRole("button", { name: "Open wiki menu" })
    .closest(".sticky");
}

function pressSlash(alreadyHandled: boolean) {
  const event = new KeyboardEvent("keydown", {
    key: "/",
    bubbles: true,
    cancelable: true,
  });
  if (alreadyHandled) event.preventDefault();
  act(() => {
    document.body.dispatchEvent(event);
  });
}

describe("WikiShell", () => {
  beforeEach(() => {
    route.pathname = "/worlds/star-wars/relationships";
  });

  it("opens the wiki search on /", async () => {
    render(<WikiShell world={world}>Article</WikiShell>);
    pressSlash(false);
    expect(
      await screen.findByRole("dialog", { name: "Search the wiki" }),
    ).toBeInTheDocument();
  });

  it("leaves a / alone when the page already handled it", async () => {
    // The search loads through next/dynamic. Opening it once first loads its
    // code, after which it renders in the same pass that opens it, so its
    // absence below is checked without waiting.
    const first = render(<WikiShell world={world}>Article</WikiShell>);
    pressSlash(false);
    await screen.findByRole("dialog", { name: "Search the wiki" });
    first.unmount();

    render(<WikiShell world={world}>Article</WikiShell>);
    pressSlash(true);
    expect(
      screen.queryByRole("dialog", { name: "Search the wiki" }),
    ).not.toBeInTheDocument();
  });

  it("shows the wiki nav and the article column around an article page", () => {
    route.pathname = "/worlds/star-wars/timeline";
    const { container } = render(
      <WikiShell world={world}>
        <WikiArticleGrid>Article</WikiArticleGrid>
      </WikiShell>,
    );
    expect(
      screen.getByRole("navigation", { name: "Star Wars wiki" }),
    ).toBeInTheDocument();
    expect(container.querySelector("[data-wiki-article]")).toHaveTextContent(
      "Article",
    );
  });

  it("hides the menu and search bar on wide screens beside an article page", () => {
    route.pathname = "/worlds/star-wars/timeline";
    render(
      <WikiShell world={world}>
        <WikiArticleGrid>Article</WikiArticleGrid>
      </WikiShell>,
    );
    const bar = menuBar();
    expect(bar).toHaveClass("lg:hidden");
  });

  it("renders the relationship map without the wiki nav or an article column", () => {
    const { container } = render(<WikiShell world={world}>Map</WikiShell>);
    expect(
      screen.queryByRole("navigation", { name: "Star Wars wiki" }),
    ).not.toBeInTheDocument();
    expect(container.querySelector("[data-wiki-article]")).toBeNull();
    expect(container).toHaveTextContent("Map");
  });

  it("keeps the menu and search bar at every width on the relationship map", () => {
    render(<WikiShell world={world}>Map</WikiShell>);
    const bar = menuBar();
    expect(bar).not.toHaveClass("lg:hidden");
    expect(
      screen.getByRole("button", { name: "Search this world" }),
    ).toBeInTheDocument();
  });

  it("keeps the menu and search bar on the relationship map of a world whose slug isn't ASCII", () => {
    // Next hands the pathname over percent-encoded.
    route.pathname =
      "/worlds/%D1%84%D0%BE%D1%80%D1%82%D1%83%D0%BD%D0%B0/relationships";
    render(
      <WikiShell world={{ ...world, name: "Фортуна", slug: "фортуна" }}>
        Map
      </WikiShell>,
    );
    const bar = menuBar();
    expect(bar).not.toHaveClass("lg:hidden");
  });

  it.each([
    [
      "a page below the relationships path",
      "/worlds/star-wars/relationships/luke",
    ],
    ["another world's relationships path", "/worlds/star-trek/relationships"],
  ])("hides the menu and search bar on wide screens on %s", (_case, path) => {
    route.pathname = path;
    render(<WikiShell world={world}>Page</WikiShell>);
    const bar = menuBar();
    expect(bar).toHaveClass("lg:hidden");
  });

  it("lines the map's menu bar up with the site header's container", () => {
    render(<WikiShell world={world}>Map</WikiShell>);
    const content = screen.getByRole("button", {
      name: "Open wiki menu",
    }).parentElement;
    // The same container classes as the site header's content row.
    expect(content).toHaveClass("mx-auto", "max-w-7xl", "px-4");
  });
});
