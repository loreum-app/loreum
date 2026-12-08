import { useReducer } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type {
  GalaxyEntity,
  GalaxyPayload,
  GalaxyRelationship,
} from "@loreum/types";
import { EMPTY_FILTERS, type GalaxyFilters } from "@/lib/galaxy/browse";
import { buildGalaxyModel } from "@/lib/galaxy/model";
import {
  galaxyReducer,
  initialGalaxyState,
  type GalaxyAction,
  type GalaxyState,
} from "@/lib/galaxy/state";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { EntityBrowser } from "./entity-browser";
import { readableText } from "./test-helpers";

/**
 * Renders the browser over the real reducer, so typing and clicking change
 * what it shows, and records every action it dispatches.
 */
function renderBrowser({
  year = 0,
  payload = galaxyFixture(),
  compact = false,
  state = {},
}: {
  year?: number;
  payload?: GalaxyPayload;
  compact?: boolean;
  state?: Partial<GalaxyState>;
} = {}) {
  const model = buildGalaxyModel(payload);
  const reducer = galaxyReducer(model, {
    reducedMotion: false,
    editable: true,
  });
  const dispatch = vi.fn<(action: GalaxyAction) => void>();
  // The harness's own dispatch, so a test can change state the way another
  // panel would, without recording the change as the browser's.
  let sendFromOutside: (action: GalaxyAction) => void = () => {};
  function Harness() {
    const [current, send] = useReducer(reducer, null, () => ({
      ...initialGalaxyState(
        model,
        { focusId: null, year },
        { mobile: compact },
      ),
      ...state,
    }));
    sendFromOutside = send;
    return (
      <EntityBrowser
        model={model}
        state={current}
        dispatch={(action) => {
          dispatch(action);
          send(action);
        }}
        entityHref={(entity) => `/worlds/star-wars/entities/${entity.slug}`}
        compact={compact}
      />
    );
  }
  const { unmount } = render(<Harness />);
  return {
    dispatch,
    unmount,
    send: (action: GalaxyAction) => act(() => sendFromOutside(action)),
  };
}

/**
 * Each card's readable text, top to bottom. It walks the list's items rather
 * than querying for the cards, since a role or selector query over 150 cards
 * takes tens to hundreds of milliseconds in jsdom.
 */
function cards(): string[] {
  const list = document.querySelector('ul[aria-label="Entities"]');
  if (!list) return [];
  return [...list.children]
    .flatMap((item) =>
      [...item.children].filter((part) =>
        part.hasAttribute("data-entity-card"),
      ),
    )
    .map(readableText);
}

const card = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`^${name} `) });
const search = () => screen.getByRole("textbox", { name: "Search entities" });
// With 150 cards on screen, a role query by name computes the accessible name
// of every card's three controls. After each change to the list that took
// over a second in jsdom, and up to five times as long when the whole suite
// runs, so the paging tests find these buttons by their text instead.
const showMore = (count: number) =>
  screen.getByText(`Show ${count} more`, { selector: "button" });
const anyShowMore = () =>
  screen.queryByText(/^Show \d+ more$/, { selector: "button" });
const chip = (label: string) =>
  within(screen.getByRole("group", { name: "Types" })).getByRole("button", {
    name: new RegExp(`^${label} `),
  });

function generatedWorld(
  count: number,
  { pairedUp = false }: { pairedUp?: boolean } = {},
): GalaxyPayload {
  const entities: GalaxyEntity[] = Array.from({ length: count }, (_, i) => ({
    id: `place-${i}`,
    slug: `place-${i}`,
    name: `Place ${i}`,
    type: "LOCATION",
    itemType: null,
    summary: null,
    imageUrl: null,
    imageCrop: null,
    tags: [],
    otherNames: [],
    gender: null,
    pronouns: null,
    life: { start: null, end: null, endDate: null },
    statuses: [],
  }));
  // Paired up, each even place has a timeless relationship with the next one.
  const template = galaxyFixture().relationships[0]!;
  const relationships: GalaxyRelationship[] = pairedUp
    ? Array.from({ length: Math.floor(count / 2) }, (_, i) => ({
        ...template,
        id: `pair-${i}`,
        sourceEntityId: `place-${2 * i}`,
        targetEntityId: `place-${2 * i + 1}`,
        start: null,
        end: null,
        period: { start: null, end: null },
        sourceAge: null,
        targetAge: null,
      }))
    : [];
  return galaxyFixture({ entities, relationships, events: [] });
}

describe("EntityBrowser", () => {
  it("lists every entity with its active and total relationship counts", () => {
    renderBrowser({ year: 0 });
    expect(cards()).toEqual([
      "Anakin Skywalker Character 2/4",
      "Luke Skywalker Character 3/4",
      "Leia Organa Character 3/3",
      "Padmé Amidala Character 0/1",
      "Rebel Alliance Organization 1/1",
      "Tatooine Location 1/1",
    ]);
  });

  it("offers a chip for each type in the world with its count", () => {
    renderBrowser();
    expect(
      within(screen.getByRole("group", { name: "Types" }))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Characters 4", "Locations 1", "Organizations 1"]);
  });

  it("shows Clear filters with the number of active filters and clears them", () => {
    const { dispatch } = renderBrowser();
    expect(
      screen.queryByRole("button", { name: /^Clear filters/ }),
    ).not.toBeInTheDocument();

    fireEvent.change(search(), { target: { value: "sky" } });
    fireEvent.click(chip("Characters"));
    expect(cards()).toEqual([
      "Anakin Skywalker Character 2/4",
      "Luke Skywalker Character 3/4",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Clear filters (2)" }));
    expect(dispatch).toHaveBeenLastCalledWith({ type: "clearFilters" });
    expect(search()).toHaveValue("");
    expect(cards()).toHaveLength(6);
  });

  it("clears the search on Escape and marks the key handled, so the map keeps its focus", () => {
    renderBrowser();
    fireEvent.change(search(), { target: { value: "sky" } });

    const typed = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      search().dispatchEvent(typed);
    });
    expect(typed.defaultPrevented).toBe(true);
    expect(search()).toHaveValue("");

    const empty = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      search().dispatchEvent(empty);
    });
    expect(empty.defaultPrevented).toBe(false);
  });

  it("marks the search field so / can focus it", () => {
    renderBrowser();
    expect(search()).toHaveAttribute("data-galaxy-search");
  });

  it("orders the cards by name when Name is chosen", () => {
    const { dispatch } = renderBrowser();
    fireEvent.click(
      within(screen.getByRole("group", { name: "Sort by" })).getByRole(
        "button",
        { name: "Name" },
      ),
    );
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "setSort",
      sort: "name",
    });
    expect(cards()).toEqual([
      "Anakin Skywalker Character 2/4",
      "Leia Organa Character 3/3",
      "Luke Skywalker Character 3/4",
      "Padmé Amidala Character 0/1",
      "Rebel Alliance Organization 1/1",
      "Tatooine Location 1/1",
    ]);
  });

  it("lists only entities with a relationship active at the year when Connected now is on", () => {
    renderBrowser({ year: 0 });
    fireEvent.click(screen.getByRole("switch", { name: "Connected now" }));
    expect(cards()).toEqual([
      "Anakin Skywalker Character 2/4",
      "Luke Skywalker Character 3/4",
      "Leia Organa Character 3/3",
      "Rebel Alliance Organization 1/1",
      "Tatooine Location 1/1",
    ]);
  });

  it("filters by a tag chosen under Tags", () => {
    renderBrowser();
    fireEvent.click(screen.getByRole("button", { name: "Tags" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Tags" })).getByRole("button", {
        name: "Rebel",
      }),
    );
    expect(cards()).toEqual([
      "Leia Organa Character 3/3",
      "Rebel Alliance Organization 1/1",
    ]);
  });

  it("picks an entity when its card is clicked and highlights it on hover", () => {
    const { dispatch } = renderBrowser();
    fireEvent.pointerEnter(card("Luke Skywalker"));
    fireEvent.pointerLeave(card("Luke Skywalker"));
    fireEvent.click(card("Luke Skywalker"));
    expect(dispatch.mock.calls).toEqual([
      [{ type: "hover", id: "luke" }],
      [{ type: "hover", id: null }],
      [{ type: "pick", id: "luke" }],
    ]);
  });

  it("locates an entity without focusing it", () => {
    const { dispatch } = renderBrowser();
    fireEvent.click(
      screen.getByRole("button", { name: "Locate Anakin Skywalker" }),
    );
    expect(dispatch.mock.calls).toEqual([[{ type: "locate", id: "anakin" }]]);
  });

  it("links each card to the entity's page", () => {
    renderBrowser();
    expect(
      screen.getByRole("link", { name: "Open Padmé Amidala" }),
    ).toHaveAttribute("href", "/worlds/star-wars/entities/padme");
  });

  it("says so when no entity matches the filters", () => {
    renderBrowser();
    fireEvent.change(search(), { target: { value: "jar jar" } });
    expect(cards()).toEqual([]);
    expect(
      screen.getByText("No entities match these filters."),
    ).toBeInTheDocument();
  });

  it("shows the first 100 cards and the rest when Show more is pressed", () => {
    renderBrowser({ payload: generatedWorld(150) });
    expect(cards()).toHaveLength(100);

    fireEvent.click(showMore(50));
    expect(cards()).toHaveLength(150);
    expect(anyShowMore()).not.toBeInTheDocument();
  });

  it("starts again from the first page when the search changes", () => {
    renderBrowser({ payload: generatedWorld(150) });
    fireEvent.click(showMore(50));
    fireEvent.change(search(), { target: { value: "place" } });
    expect(cards()).toHaveLength(100);
  });

  it("starts again from the first page when the search is cleared after Show more", () => {
    renderBrowser({ payload: generatedWorld(150) });
    fireEvent.click(showMore(50));
    fireEvent.change(search(), { target: { value: "l" } });
    fireEvent.change(search(), { target: { value: "" } });
    expect(cards()).toHaveLength(100);
  });

  it("starts again from the first page when the sort changes", () => {
    renderBrowser({ payload: generatedWorld(150) });
    fireEvent.click(showMore(50));
    fireEvent.click(
      within(screen.getByRole("group", { name: "Sort by" })).getByRole(
        "button",
        { name: "Name" },
      ),
    );
    expect(cards()).toHaveLength(100);
  });

  it("keeps filters behind a Filters button with a count in the compact layout", () => {
    const filters: GalaxyFilters = {
      ...EMPTY_FILTERS,
      types: ["CHARACTER"],
      connectedNow: true,
    };
    renderBrowser({ compact: true, state: { filters } });
    expect(search()).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Types" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Clear filters (2)" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Filters (2)" }));
    expect(screen.getByRole("group", { name: "Types" })).toBeInTheDocument();
  });

  it("names the Filters button without a count when no filter is active", () => {
    renderBrowser({ compact: true });
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
  });

  it("shows the Steps from focus slider only in worlds above the scene limit", () => {
    const { dispatch } = renderBrowser({ payload: generatedWorld(301) });
    // Base UI hides the thumb in jsdom, which has no layout, so the slider is
    // found by its label rather than its role.
    const depth = screen.getByLabelText("Steps from focus");
    expect(depth).toHaveAttribute("min", "1");
    expect(depth).toHaveAttribute("max", "4");
    expect(depth).toHaveAttribute("step", "1");
    expect(depth).toHaveAttribute("aria-valuetext", "2");

    depth.focus();
    fireEvent.keyDown(depth, { key: "End" });
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "setDepth",
      depth: "all",
    });
    expect(depth).toHaveAttribute("aria-valuetext", "All");
  });

  it("leaves out the Steps from focus slider in a world at the scene limit", () => {
    renderBrowser({ payload: generatedWorld(300) });
    expect(screen.queryByLabelText("Steps from focus")).not.toBeInTheDocument();
  });
  it("keeps the expanded cards while the year moves with Connected now on", () => {
    // Pairs from the 61st on start at 0 BBY, so at 10 BBY only 120 places
    // are connected.
    const payload = generatedWorld(150, { pairedUp: true });
    for (const rel of payload.relationships.slice(60)) {
      rel.period = { start: 0, end: null };
    }
    const { send } = renderBrowser({ payload, year: 0 });
    fireEvent.click(screen.getByRole("switch", { name: "Connected now" }));
    fireEvent.click(showMore(50));
    expect(cards()).toHaveLength(150);

    send({ type: "setYear", year: -10 });
    expect(cards()).toHaveLength(120);
    expect(anyShowMore()).not.toBeInTheDocument();

    send({ type: "togglePlay" });
    send({ type: "tick", seconds: 5 });
    expect(cards()).toHaveLength(150);
  });

  it("keeps the cards shown when the year moves without Connected now", () => {
    const { send } = renderBrowser({ payload: generatedWorld(150) });
    fireEvent.click(showMore(50));

    send({ type: "setYear", year: -10 });
    expect(cards()).toHaveLength(150);
  });

  it("shows the focused entity's card after the first page when it sorts further down", () => {
    // Names sort as text, so "Place 99" comes last of the 150.
    renderBrowser({
      payload: generatedWorld(150),
      state: { focusId: "place-99" },
    });
    expect(cards()).toHaveLength(101);
    expect(cards().slice(100)).toEqual(["Place 99 Location 0/0"]);
    expect(
      screen.getByText("Place 99").closest("[data-entity-card]"),
    ).toHaveAttribute("aria-current", "true");

    fireEvent.click(showMore(50));
    expect(cards()).toHaveLength(150);
    expect(cards().at(-1)).toBe("Place 99 Location 0/0");
  });

  it("clears the highlight when the hovered card is filtered out", () => {
    const { dispatch } = renderBrowser();
    fireEvent.pointerEnter(card("Luke Skywalker"));
    fireEvent.change(search(), { target: { value: "leia" } });
    expect(dispatch.mock.calls).toEqual([
      [{ type: "hover", id: "luke" }],
      [
        {
          type: "setFilters",
          filters: { ...EMPTY_FILTERS, query: "leia" },
        },
      ],
      [{ type: "hover", id: null }],
    ]);
  });

  it("clears the highlight when the browser closes under the pointer", () => {
    const { dispatch, unmount } = renderBrowser();
    fireEvent.pointerEnter(card("Luke Skywalker"));
    unmount();
    expect(dispatch.mock.calls).toEqual([
      [{ type: "hover", id: "luke" }],
      [{ type: "hover", id: null }],
    ]);
  });
});
