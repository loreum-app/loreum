import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import {
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import type {
  RelationshipCore,
  WikiEntityRef,
  WikiOverview,
  WikiRelationship,
} from "@loreum/types";
import type { GalaxySceneProps } from "@/components/galaxy/scene/galaxy-scene";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { wikiGet } from "@/lib/wiki-api";
import { SearchIndexProvider } from "@/components/wiki/search-index";
import RelationshipsPage from "./page";

vi.mock("@/lib/wiki-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/wiki-api")>()),
  wikiGet: vi.fn(),
}));

const { detectWebGL } = vi.hoisted(() => ({
  detectWebGL: vi.fn(() => true),
}));
vi.mock("@/lib/galaxy/webgl", () => ({ detectWebGL }));

// The real scene needs WebGL, which jsdom lacks. The stub stands in for it
// and can report a lost context, as the scene would.
vi.mock("@/components/galaxy/scene/galaxy-scene", () => ({
  GalaxyScene: (props: GalaxySceneProps) => (
    <div data-testid="galaxy-scene" data-focus={props.focusId ?? ""}>
      <button type="button" onClick={() => props.onContextLost()}>
        Lose the WebGL context
      </button>
    </div>
  ),
}));

// jsdom has no 2D canvas, so the legend's icons are stand-ins.
vi.mock("@/components/galaxy/scene/node-art", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/components/galaxy/scene/node-art")
  >()),
  drawNode: () => ({ toDataURL: () => "data:image/png;base64,aWNvbg==" }),
}));

function ref(id: string, name: string): WikiEntityRef {
  return {
    id,
    name,
    slug: id,
    type: "CHARACTER",
    summary: null,
    imageUrl: null,
    imageCrop: null,
  };
}

const anakin = ref("anakin-skywalker", "Anakin Skywalker");
const luke = ref("luke-skywalker", "Luke Skywalker");
const obiWan = ref("obi-wan-kenobi", "Obi-Wan Kenobi");

function relationship(
  fields: Partial<RelationshipCore> &
    Pick<RelationshipCore, "id" | "label"> &
    Pick<WikiRelationship, "sourceEntity" | "targetEntity">,
): WikiRelationship {
  return {
    kind: "general",
    targetLabel: null,
    bidirectional: false,
    description: null,
    start: null,
    end: null,
    period: { start: null, end: null },
    sourceAge: null,
    targetAge: null,
    ...fields,
  };
}

const relationships = [
  relationship({
    id: "luke",
    label: "Father of",
    targetLabel: "Son of",
    sourceEntity: anakin,
    targetEntity: luke,
  }),
  relationship({
    id: "mentor",
    label: "Mentor of",
    sourceEntity: obiWan,
    targetEntity: anakin,
  }),
];

/** The list's sections as a reader sees them: each heading and its rows. */
function listSections(container: HTMLElement) {
  const list = within(container).getByRole("region", {
    name: "Relationship list",
  });
  return within(list)
    .getAllByRole("region")
    .map((section) => ({
      heading: within(section).getByRole("heading").textContent,
      rows: within(section)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    }));
}

const expectedSections = [
  {
    heading: "Father of",
    rows: ["Anakin Skywalker Father of / Son of Luke Skywalker"],
  },
  {
    heading: "Mentor of",
    rows: ["Obi-Wan Kenobi Mentor of Anakin Skywalker"],
  },
];

async function page() {
  return (
    <SearchIndexProvider worldSlug="star-wars">
      {await RelationshipsPage({
        params: Promise.resolve({ slug: "star-wars" }),
      })}
    </SearchIndexProvider>
  );
}

const scene = () => screen.findByTestId("galaxy-scene");

// The map's interface is a dynamic chunk. Loading it once up front keeps
// the first test's wait from including the cold import.
beforeAll(async () => {
  await import("@/components/galaxy/galaxy-stage");
});

beforeEach(() => {
  vi.mocked(wikiGet).mockReset();
  vi.mocked(wikiGet).mockImplementation(async (path: string) => {
    if (path === "/worlds/star-wars") {
      return { name: "Star Wars", slug: "star-wars" } as WikiOverview;
    }
    if (path === "/worlds/star-wars/galaxy") return galaxyFixture();
    if (path === "/worlds/star-wars/relationships") return relationships;
    throw new Error(`unexpected request ${path}`);
  });
  detectWebGL.mockReturnValue(true);
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  // jsdom has no font loading; the theme's fonts count as loaded at once.
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: vi.fn(() => Promise.resolve([])) },
  });
  window.localStorage.clear();
  window.history.replaceState(null, "", "/worlds/star-wars/relationships");
});

describe("Wiki relationships page", () => {
  it("renders the relationship list in the HTML in both views, for search engines and readers without WebGL", async () => {
    for (const address of [
      "/worlds/star-wars/relationships",
      "/worlds/star-wars/relationships?view=list",
    ]) {
      window.history.replaceState(null, "", address);
      const html = document.createElement("div");
      html.innerHTML = renderToString(await page());
      // Labels refer to headings by id, which needs the document.
      document.body.append(html);

      const mapLoading = within(html).getByRole("status");
      const list = within(html).getByRole("region", {
        name: "Relationship list",
      });
      expect(mapLoading).toHaveTextContent("Loading the relationship map");
      // The list follows the full-screen map.
      expect(
        mapLoading.compareDocumentPosition(list) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(listSections(html)).toEqual(expectedSections);
      html.remove();
    }
  });

  it("opens on the map with the list after it", async () => {
    const { container } = render(await page());

    expect(await scene()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Map" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(listSections(container)).toEqual(expectedSections);
  });

  it("keeps the list after the map in the accessibility tree, as the map's accessible alternative", async () => {
    // As with the map alone on screen: every observed element is out of view.
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private callback: IntersectionObserverCallback) {}
        observe(target: Element) {
          this.callback(
            [{ target, isIntersecting: false } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
        }
        unobserve() {}
        disconnect() {}
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    render(await page());
    await scene();
    const list = screen.getByRole("region", { name: "Relationship list" });

    // The query skips anything hidden from assistive technology.
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      "Star Wars",
      "Anakin Skywalker",
      "Luke Skywalker",
      "Obi-Wan Kenobi",
      "Anakin Skywalker",
    ]);
    // jsdom doesn't apply content-visibility, so the hiding styles are
    // checked on the list and everything around it.
    const hiders: string[] = [];
    for (
      let element: HTMLElement | null = within(list).getAllByRole("link")[1]!;
      element !== null;
      element = element.parentElement
    ) {
      const styles = `${element.className} ${element.getAttribute("style") ?? ""}`;
      if (
        element.hidden ||
        element.getAttribute("aria-hidden") === "true" ||
        /content-visibility:\s*hidden/.test(styles)
      ) {
        hiders.push(element.tagName);
      }
    }
    expect(hiders).toEqual([]);
  });

  it("shows the list alone when the address asks for it", async () => {
    window.history.replaceState(
      null,
      "",
      "/worlds/star-wars/relationships?view=list",
    );
    const { container } = render(await page());

    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(listSections(container)).toEqual(expectedSections);
  });

  it("switches the server's map view to the list after hydrating when the address asks for the list", async () => {
    window.history.replaceState(
      null,
      "",
      "/worlds/star-wars/relationships?view=list",
    );
    const tree = await page();
    const container = document.createElement("div");
    container.innerHTML = renderToString(tree);
    document.body.append(container);
    expect(within(container).getByRole("status")).toHaveTextContent(
      "Loading the relationship map",
    );

    const recoverableErrors: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, tree, {
        onRecoverableError: (error) => recoverableErrors.push(error),
      });
    });

    expect(recoverableErrors).toEqual([]);
    expect(within(container).queryByRole("status")).not.toBeInTheDocument();
    expect(
      within(container).getByRole("button", { name: "List" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(listSections(container)).toEqual(expectedSections);
    act(() => root?.unmount());
    container.remove();
  });

  it("replaces a map that lost its WebGL context for good with the note and the list", async () => {
    const { container } = render(await page());
    fireEvent.click(
      await screen.findByRole("button", { name: "Lose the WebGL context" }),
    );

    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
    expect(screen.getAllByRole("note").map((note) => note.textContent)).toEqual(
      [
        "The relationship map stopped working, so Loreum shows the list instead.",
      ],
    );
    expect(
      screen.queryByRole("group", { name: "View" }),
    ).not.toBeInTheDocument();
    expect(listSections(container)).toEqual(expectedSections);
    // The list is the page's article, as on a device without WebGL.
    expect(
      Array.from(
        container.querySelectorAll("[data-wiki-article] h2[id]"),
        (heading) => heading.textContent,
      ),
    ).toEqual(["Father of", "Mentor of"]);
  });

  it("gives the list view's sections to the wiki menu bar, so a phone reader can jump between them", async () => {
    window.history.replaceState(
      null,
      "",
      "/worlds/star-wars/relationships?view=list",
    );
    const { container } = render(await page());

    expect(
      Array.from(
        container.querySelectorAll("[data-wiki-article] h2[id]"),
        (heading) => heading.textContent,
      ),
    ).toEqual(["Father of", "Mentor of"]);
  });

  it("keeps the map view's list out of the wiki menu bar", async () => {
    const { container } = render(await page());
    await scene();

    expect(container.querySelector("[data-wiki-article]")).toBeNull();
  });

  it("switches between the map and the list and keeps the choice in the address", async () => {
    render(await page());
    await scene();

    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
    expect(window.location.search).toBe("?view=list");

    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(await scene()).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("returns to the map when the reader goes Back from the list", async () => {
    render(await page());
    await scene();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();

    // Back to the entry before the switch, which had no view in it.
    window.history.replaceState(null, "", "/worlds/star-wars/relationships");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(await scene()).toBeInTheDocument();
  });

  it("keeps the list with a note when the map's data fails to load", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => logged.mockRestore());
    const fetchWorld = vi.mocked(wikiGet).getMockImplementation()!;
    vi.mocked(wikiGet).mockImplementation(async (path: string) => {
      if (path === "/worlds/star-wars/galaxy") {
        throw new Error(
          "Public wiki API returned 500 for /worlds/star-wars/galaxy",
        );
      }
      return fetchWorld(path);
    });

    const { container } = render(await page());

    expect(screen.getAllByRole("note").map((note) => note.textContent)).toEqual(
      [
        "The relationship map stopped working, so Loreum shows the list instead.",
      ],
    );
    expect(screen.queryByTestId("galaxy-scene")).not.toBeInTheDocument();
    expect(listSections(container)).toEqual(expectedSections);
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it("shows the list with a note and no view switch when the device has no WebGL", async () => {
    detectWebGL.mockReturnValue(false);
    const { container } = render(await page());

    expect(screen.getByRole("note")).toHaveTextContent(
      "The relationship map needs 3D graphics, which this device doesn't support.",
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "View" }),
    ).not.toBeInTheDocument();
    expect(listSections(container)).toEqual(expectedSections);
  });

  it("shows no editing controls on the wiki", async () => {
    window.history.replaceState(
      null,
      "",
      "/worlds/star-wars/relationships?focus=luke",
    );
    render(await page());
    await scene();
    // The focused entity's card is open, so its controls would be showing.
    expect(
      screen.getByRole("heading", { name: "Luke Skywalker" }),
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: "Add relationship" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Connect" }),
    ).not.toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /^Actions for / })).toEqual(
      [],
    );
  });

  it("links entities to their wiki articles", async () => {
    window.history.replaceState(
      null,
      "",
      "/worlds/star-wars/relationships?focus=luke",
    );
    render(await page());
    await scene();

    expect(screen.getByRole("link", { name: "Open page" })).toHaveAttribute(
      "href",
      "/worlds/star-wars/entities/luke",
    );
  });

  it("requests only the overview, the galaxy, and the relationships", async () => {
    await RelationshipsPage({
      params: Promise.resolve({ slug: "star-wars" }),
    });

    expect(vi.mocked(wikiGet).mock.calls).toEqual([
      ["/worlds/star-wars"],
      ["/worlds/star-wars/galaxy"],
      ["/worlds/star-wars/relationships"],
    ]);
  });
});
