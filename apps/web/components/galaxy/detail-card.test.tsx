import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GalaxyPayload } from "@loreum/types";
import { buildGalaxyModel } from "@/lib/galaxy/model";
import {
  initialGalaxyState,
  type GalaxyAction,
  type GalaxyState,
} from "@/lib/galaxy/state";
import { galaxyFixture } from "@/lib/galaxy/test-fixtures";
import { DetailCard, type DetailCardProps } from "./detail-card";
import { readableText } from "./test-helpers";

/** Props for a card focused on `focusId` (null for the overview) at `year`. */
function focused(
  focusId: string | null,
  year: number,
  {
    payload = galaxyFixture(),
    state = {},
    editing,
  }: {
    payload?: GalaxyPayload;
    state?: Partial<GalaxyState>;
    editing?: DetailCardProps["editing"];
  } = {},
) {
  const model = buildGalaxyModel(payload);
  return {
    model,
    state: {
      ...initialGalaxyState(model, { focusId, year }, { mobile: false }),
      ...state,
    },
    dispatch: vi.fn<(action: GalaxyAction) => void>(),
    entityHref: (entity: { slug: string }) => `/e/${entity.slug}`,
    editing,
  } satisfies DetailCardProps;
}

/** The focused entity's name and each labelled line under it. */
function header(): Record<string, string> {
  const fields: Record<string, string> = {
    name: screen.getByRole("heading", { level: 2 }).textContent ?? "",
  };
  document.querySelectorAll("[data-detail-field]").forEach((field) => {
    fields[field.getAttribute("data-detail-field")!] = readableText(field);
  });
  return fields;
}

/** Each connection group's label and its rows, top to bottom. */
function connectionGroups(): { label: string; rows: string[] }[] {
  const section = screen.getByRole("region", { name: "Connections" });
  return within(section)
    .getAllByRole("group")
    .map((group) => ({
      label: group.querySelector("h4")?.textContent ?? "",
      rows: within(group)
        .getAllByRole("listitem")
        .map((row) => readableText(row.querySelector("[data-connection]")!)),
    }));
}

describe("DetailCard", () => {
  it("highlights a connection on the map while the pointer is on its row, but not for a tap", () => {
    const props = focused("luke", 4);
    render(<DetailCard {...props} />);
    const row = screen.getByText("Leia Organa").closest("button")!;
    fireEvent.pointerEnter(row, { pointerType: "touch" });
    fireEvent.pointerEnter(row, { pointerType: "mouse" });
    fireEvent.pointerLeave(row, { pointerType: "mouse" });
    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "hover", id: "leia" }],
      [{ type: "hover", id: null }],
    ]);
  });

  it("shows the focused entity's header with other names, status, age, and page link", () => {
    // The timeline runs past Anakin's death, so the slider can sit after it.
    const payload = galaxyFixture({ range: { start: -46, end: 10 } });
    render(<DetailCard {...focused("anakin", 10, { payload })} />);
    expect(header()).toEqual({
      name: "Anakin Skywalker",
      type: "Character",
      otherNames: "Also known as Darth Vader",
      status: "Deceased by 10 ABY",
      age: "Died at 45, in 4 ABY",
    });
    expect(screen.getByRole("link", { name: "Open page" })).toHaveAttribute(
      "href",
      "/e/anakin",
    );
  });

  it("lists several other names with an Oxford comma", () => {
    const payload = galaxyFixture();
    const anakin = payload.entities.find((entity) => entity.id === "anakin")!;
    anakin.otherNames = ["Darth Vader", "Ani", "The Chosen One"];
    render(<DetailCard {...focused("anakin", 0, { payload })} />);
    expect(header().otherNames).toBe(
      "Also known as Darth Vader, Ani, and The Chosen One",
    );
  });

  it("shows gender and pronouns next to the name when they are set", () => {
    const payload = galaxyFixture();
    const luke = payload.entities.find((entity) => entity.id === "luke")!;
    luke.gender = "Male";
    luke.pronouns = "he/him";
    const leia = payload.entities.find((entity) => entity.id === "leia")!;
    leia.gender = "Female";

    const { unmount } = render(
      <DetailCard {...focused("luke", 0, { payload })} />,
    );
    expect(header()).toEqual({
      name: "Luke Skywalker",
      genderAndPronouns: "Male · he/him",
      type: "Character",
      age: "Age 19 in 0 BBY",
    });
    unmount();

    render(<DetailCard {...focused("leia", 0, { payload })} />);
    expect(header()).toEqual({
      name: "Leia Organa",
      genderAndPronouns: "Female",
      type: "Character",
      age: "Age 19 in 0 BBY",
    });
  });

  it("groups connections by the label on the focused entity's side, with period, age, and state", () => {
    render(<DetailCard {...focused("luke", 0)} />);
    expect(connectionGroups()).toEqual([
      { label: "Raised on", rows: ["Tatooine · until 0 BBY"] },
      {
        label: "Son of",
        rows: ["Anakin Skywalker · from Birth of the twins · under a year old"],
      },
      { label: "Twin of", rows: ["Leia Organa · from Birth of the twins"] },
      {
        label: "Confronted",
        rows: ["Anakin Skywalker · from 3 ABY to 4 ABY · Later"],
      },
    ]);
    expect(
      screen.getByText("3 of 4 active in 0 BBY", { exact: true }),
    ).toBeInTheDocument();
  });

  it("lists a connection without the focused entity's label under Other connections, from source to target", () => {
    render(<DetailCard {...focused("tatooine", 4)} />);
    expect(connectionGroups()).toEqual([
      {
        label: "Other connections",
        rows: ["Luke Skywalker → Raised on → Tatooine · until 0 BBY · Ended"],
      },
    ]);
  });

  it("heads groups only with the focused entity's own labels, never another entity's", () => {
    // Saved before each side had a label, as a bare noun from Anakin's side.
    const fixture = galaxyFixture();
    const payload = galaxyFixture({
      relationships: fixture.relationships.map((rel) =>
        rel.id === "r1" ? { ...rel, label: "Father", targetLabel: null } : rel,
      ),
    });

    render(<DetailCard {...focused("luke", 0, { payload })} />);

    expect(connectionGroups()).toEqual([
      { label: "Raised on", rows: ["Tatooine · until 0 BBY"] },
      { label: "Twin of", rows: ["Leia Organa · from Birth of the twins"] },
      {
        label: "Confronted",
        rows: ["Anakin Skywalker · from 3 ABY to 4 ABY · Later"],
      },
      {
        label: "Other connections",
        rows: [
          "Anakin Skywalker → Father → Luke Skywalker · from Birth of the twins · under a year old",
        ],
      },
    ]);
  });

  it("says so when the focused entity has no relationships", () => {
    const payload = galaxyFixture({ relationships: [] });
    render(<DetailCard {...focused("luke", 0, { payload })} />);
    expect(
      within(screen.getByRole("region", { name: "Connections" })).getByText(
        "No relationships recorded yet.",
      ),
    ).toBeInTheDocument();
  });

  it("refocuses on a connection when it is clicked", () => {
    const props = focused("luke", 0);
    render(<DetailCard {...props} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Leia Organa · from Birth of the twins",
      }),
    );
    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "focus", id: "leia" }],
    ]);
  });

  it("moves the slider to an event in On the timeline", () => {
    const props = focused("luke", 0);
    render(<DetailCard {...props} />);
    const timeline = screen.getByRole("region", { name: "On the timeline" });
    expect(
      within(timeline)
        .getAllByRole("button")
        .map((event) => ({
          text: readableText(event),
          now: event.getAttribute("aria-current"),
        })),
    ).toEqual([
      { text: "19 BBY Birth of the twins", now: null },
      { text: "0 BBY Battle of Yavin", now: "time" },
      { text: "4 ABY Battle of Endor", now: null },
    ]);

    fireEvent.click(
      within(timeline).getByRole("button", { name: /Birth of the twins/ }),
    );
    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "setYear", year: -19 }],
    ]);
  });

  it("shows the world overview and the most connected entities with nothing focused", () => {
    const payload = galaxyFixture({
      world: {
        name: "Star Wars",
        slug: "star-wars",
        description: "A galaxy far, far away.",
      },
    });
    const props = focused(null, 0, { payload });
    render(<DetailCard {...props} />);

    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "Star Wars",
    );
    expect(screen.getByText("A galaxy far, far away.")).toBeInTheDocument();
    expect(
      screen
        .getAllByRole("listitem")
        .filter((item) => item.closest("[data-world-stats]"))
        .map(readableText),
    ).toEqual(["6 Entities", "7 Relationships", "3 Events"]);
    const mostConnected = screen.getByRole("region", {
      name: "Most connected",
    });
    expect(
      within(mostConnected).getAllByRole("button").map(readableText),
    ).toEqual([
      "Anakin Skywalker 4 relationships",
      "Luke Skywalker 4 relationships",
      "Leia Organa 3 relationships",
      "Padmé Amidala 1 relationship",
      "Rebel Alliance 1 relationship",
      "Tatooine 1 relationship",
    ]);

    fireEvent.click(
      within(mostConnected).getByRole("button", { name: /^Leia Organa/ }),
    );
    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "focus", id: "leia" }],
    ]);
  });

  it("counts a single entity, relationship, and event in the singular", () => {
    const fixture = galaxyFixture();
    const payload = galaxyFixture({
      entities: fixture.entities.filter((entity) => entity.id === "luke"),
      relationships: [
        {
          ...fixture.relationships[0]!,
          id: "self",
          sourceEntityId: "luke",
          targetEntityId: "luke",
        },
      ],
      events: fixture.events.slice(0, 1),
    });
    render(<DetailCard {...focused(null, 0, { payload })} />);
    expect(
      screen
        .getAllByRole("listitem")
        .filter((item) => item.closest("[data-world-stats]"))
        .map(readableText),
    ).toEqual(["1 Entity", "1 Relationship", "1 Event"]);
  });

  it("offers no editing controls without editing callbacks", () => {
    render(<DetailCard {...focused("luke", 0)} />);
    expect(
      screen.queryByRole("button", { name: "Add relationship" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Connect" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Actions for / }),
    ).not.toBeInTheDocument();
  });

  it("offers Add relationship and Connect when editing is allowed", () => {
    const editing = { onAdd: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() };
    const props = focused("luke", 0, { editing });
    render(<DetailCard {...props} />);

    const connect = screen.getByRole("button", { name: "Connect" });
    expect(connect).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: "Add relationship" }));
    fireEvent.click(connect);
    expect(editing.onAdd.mock.calls).toEqual([["luke"]]);
    expect(props.dispatch.mock.calls).toEqual([[{ type: "startConnect" }]]);
  });

  it("marks Connect pressed while connect mode is on", () => {
    const editing = { onAdd: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() };
    render(
      <DetailCard
        {...focused("luke", 0, {
          editing,
          state: { connect: { sourceId: "luke" } },
        })}
      />,
    );
    expect(screen.getByRole("button", { name: "Connect" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("edits and deletes a connection from its menu when editing is allowed", async () => {
    const editing = { onAdd: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() };
    render(<DetailCard {...focused("luke", 0, { editing })} />);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Actions for Son of Anakin Skywalker",
      }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit relationship" }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Actions for Confronted Anakin Skywalker",
      }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete relationship" }),
    );

    expect(editing.onEdit.mock.calls).toEqual([["r1"]]);
    expect(editing.onDelete.mock.calls).toEqual([["r5"]]);
  });

  it("shows the breadcrumb of the focus history and goes back", () => {
    const props = focused("luke", 0, {
      state: { history: ["padme", "anakin", "leia", "rebels"] },
    });
    render(<DetailCard {...props} />);
    const crumbs = screen.getByRole("navigation", { name: "Focus history" });
    expect(within(crumbs).getAllByRole("listitem").map(readableText)).toEqual([
      "All",
      "Anakin Skywalker",
      "Leia Organa",
      "Rebel Alliance",
      "Luke Skywalker",
    ]);

    fireEvent.click(
      screen.getByRole("button", { name: "Back to Rebel Alliance" }),
    );
    fireEvent.click(
      within(crumbs).getByRole("button", { name: "Anakin Skywalker" }),
    );
    fireEvent.click(within(crumbs).getByRole("button", { name: "All" }));
    expect(props.dispatch.mock.calls).toEqual([
      [{ type: "back" }],
      [{ type: "crumb", index: 1 }],
      [{ type: "crumb", index: -1 }],
    ]);
  });

  it("leaves out the Back button when there is no earlier focus", () => {
    render(<DetailCard {...focused("luke", 0)} />);
    expect(
      screen.queryByRole("button", { name: /^Back to / }),
    ).not.toBeInTheDocument();
  });
});
