import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WikiShell, type WikiShellWorld } from "./wiki-shell";

vi.mock("next/navigation", () => ({
  usePathname: () => "/worlds/star-wars/relationships",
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
  },
  credit: null,
};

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
  it("opens the wiki search on /", async () => {
    render(<WikiShell world={world}>Article</WikiShell>);
    pressSlash(false);
    expect(
      await screen.findByRole("dialog", { name: "Search the wiki" }),
    ).toBeInTheDocument();
  });

  it("leaves a / alone when the page already handled it", async () => {
    render(<WikiShell world={world}>Article</WikiShell>);
    pressSlash(true);
    // The search loads through next/dynamic, so give it the same chance to
    // appear as the test above before checking that it didn't.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(
      screen.queryByRole("dialog", { name: "Search the wiki" }),
    ).not.toBeInTheDocument();
  });
});
