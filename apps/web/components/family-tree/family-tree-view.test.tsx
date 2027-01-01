import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { familyOf, type TieLine } from "@/lib/family-tree/test-family";
import { FamilyTreeView } from "./family-tree-view";
import type { FamilyPerson } from "@loreum/types";
import type { FamilyEditing } from "./person-panel";

let wide = true;
beforeEach(() => {
  wide = true;
  window.history.replaceState(null, "", "/worlds/reach/relationships/family");
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("min-width") ? wide : true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

const LINES: TieLine[] = [
  "Ada parent Cleo",
  "Bram parent Cleo",
  "Ada partner Bram",
  "Cleo parent Dov",
  "Dov parent Edric",
  "Edric parent Finn",
  "Gale parent Hugo",
];

async function show(
  lines: TieLine[] = LINES,
  editing?: FamilyEditing,
  findPerson: (slug: string) => Promise<FamilyPerson | null> = async () => null,
): Promise<void> {
  await act(async () => {
    render(
      <FamilyTreeView
        payload={familyOf(lines)}
        pathname="/worlds/reach/relationships/family"
        personHref={({ slug }) => `/worlds/reach/entities/${slug}`}
        findPerson={findPerson}
        editing={editing}
        empty={<p>No families are recorded yet.</p>}
      />,
    );
  });
  const list = window.location.search.includes("view=list");
  if (wide && !list)
    await screen.findByRole("group", { name: /^Family tree of/ });
}

const card = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`^${name}(,|$)`) });
const cardNames = () =>
  [...document.querySelectorAll("[data-card] > button:first-child")].map(
    (button) => button.getAttribute("aria-label")!.split(",")[0],
  );

describe("the family tree", () => {
  it("starts from whoever has the most descendants, two generations down", async () => {
    await show();

    expect(
      screen.getByRole("heading", { name: "Family of Ada" }),
    ).toBeInTheDocument();
    expect(cardNames().sort()).toEqual(["Ada", "Bram", "Cleo", "Dov"]);
  });

  it("opens and closes a branch with its button and with plus and minus", async () => {
    await show();
    fireEvent.click(
      screen.getByRole("button", { name: /^Show 1 more relative of Dov/ }),
    );
    expect(cardNames()).toContain("Edric");

    card("Dov").focus();
    fireEvent.keyDown(card("Dov"), { key: "-" });
    expect(cardNames()).not.toContain("Edric");
    fireEvent.keyDown(card("Dov"), { key: "+" });
    expect(cardNames()).toContain("Edric");
  });

  it("goes from card to card with the arrow keys, with one stop for Tab", async () => {
    await show();
    card("Ada").focus();
    fireEvent.keyDown(card("Ada"), { key: "ArrowDown" });
    expect(card("Cleo")).toHaveFocus();
    fireEvent.keyDown(card("Cleo"), { key: "ArrowDown" });
    expect(card("Dov")).toHaveFocus();

    expect(
      [...document.querySelectorAll('[data-card] button[tabindex="0"]')].map(
        (button) => button.getAttribute("aria-label"),
      ),
    ).toEqual([card("Dov").getAttribute("aria-label")]);
    fireEvent.keyDown(card("Dov"), { key: "Home" });
    expect(card("Ada")).toHaveFocus();
  });

  it("marks a second card for the same person and leads to the first", async () => {
    window.history.replaceState(null, "", "?person=ada");
    await show(["Ada parent Bram", "Bram parent Cleo", "Cleo parent Ada"]);

    const repeats = screen.getAllByRole("button", {
      name: /also shown elsewhere/,
    });
    fireEvent.click(repeats[0]!);
    const name = repeats[0]!.getAttribute("aria-label")!.split(",")[0]!;
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(
      new RegExp(`^${name}, \\d`),
    );
  });

  it("opens a person's family and gives the focus back when it closes", async () => {
    await show();
    fireEvent.click(card("Cleo"));

    const panel = screen.getByRole("complementary", { name: "Family of Cleo" });
    expect(panel).toHaveFocus();
    expect(
      within(within(panel).getByRole("region", { name: "Parents" }))
        .getAllByRole("listitem")
        .map((row) => row.textContent),
    ).toEqual(["Ada", "Bram"]);
    // Readers aren't told that a group is empty.
    expect(within(panel).queryByText("None recorded")).not.toBeInTheDocument();
    expect(
      within(panel).queryByRole("button", { name: /^Add/ }),
    ).not.toBeInTheDocument();

    fireEvent.keyDown(panel, { key: "Escape" });
    expect(panel).not.toBeInTheDocument();
    expect(card("Cleo")).toHaveFocus();
  });

  it("puts a person at the center and in the address", async () => {
    await show();
    fireEvent.click(card("Dov"));
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Center the tree here" }),
      );
    });

    expect(
      screen.getByRole("heading", { name: "Family of Dov", level: 1 }),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("?person=dov");
    expect(cardNames()).toContain("Finn");
  });

  it("says when the address names someone without a family", async () => {
    window.history.replaceState(null, "", "?person=nobody");
    await show();

    expect(screen.getByRole("status")).toHaveTextContent(
      "No family is recorded for that character. This is the family of Ada.",
    );
  });

  it("follows an address from before a rename to the same person", async () => {
    window.history.replaceState(null, "", "?person=old-name&view=list");
    const cleo = familyOf(LINES).people.find(({ id }) => id === "cleo")!;
    await show(LINES, undefined, async () => cleo);

    expect(
      screen.getByRole("heading", { name: "Family of Cleo", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows no other family while it looks an address up, and says when it can't", async () => {
    window.history.replaceState(null, "", "?person=old-name&view=list");
    const cleo = familyOf(LINES).people.find(({ id }) => id === "cleo")!;
    let fail = (_: Error) => {};
    const findPerson = vi
      .fn()
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          fail = reject;
        }),
      )
      .mockResolvedValueOnce(cleo);
    await show(LINES, undefined, findPerson);
    expect(screen.getByText("Loading...")).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toEqual([]);

    await act(async () => fail(new Error("The server is away.")));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "That character's family couldn't load. The server is away.",
    );
    expect(screen.queryAllByRole("listitem")).toEqual([]);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(
      screen.getByRole("heading", { name: "Family of Cleo", level: 1 }),
    ).toBeInTheDocument();
  });

  it("lets authors add each kind of relative", async () => {
    const onAdd = vi.fn();
    await show(LINES, { onAdd, onEdit: vi.fn(), onRemove: vi.fn() });
    fireEvent.click(card("Cleo"));
    fireEvent.click(
      screen.getByRole("button", { name: "Add a partner of Cleo" }),
    );

    expect(onAdd).toHaveBeenCalledWith({
      person: expect.objectContaining({ slug: "cleo", name: "Cleo" }),
      meaning: "partner",
    });
  });
});

describe("the family list", () => {
  it("is the first view in a narrow window, with everyone in words", async () => {
    wide = false;
    await show();

    const entries = screen
      .getAllByRole("listitem")
      .filter((item) => item.id !== "")
      .map((item) => item.textContent);
    expect(entries).toEqual([
      "AdaPartners:BramChildren:Cleo",
      "BramPartners:AdaChildren:Cleo",
      "CleoParents:Ada,BramChildren:Dov",
      "DovParents:CleoChildren:Edric",
      "EdricParents:DovChildren:Finn",
      "FinnParents:Edric",
    ]);
  });

  it("shortens a long list of relatives, and opens the rest", async () => {
    wide = false;
    const names = Array.from(
      { length: 20 },
      (_, index) => `Kid${String(index).padStart(2, "0")}`,
    );
    await show(names.map((name): TieLine => `Ada parent ${name}`));
    const entry = document.getElementById("family-kid05")!;
    expect(entry).toHaveTextContent(
      "Siblings:Kid00,Kid01,Kid02,Kid03,Kid04,Kid06,Kid07,Kid08,Kid09,Kid10,Kid11,Kid12,and 7 more siblings of Kid05",
    );
    fireEvent.click(
      within(entry).getByRole("button", {
        name: "and 7 more siblings of Kid05",
      }),
    );
    expect(
      within(
        within(
          screen.getByRole("complementary", { name: "Family of Kid05" }),
        ).getByRole("region", { name: "Siblings" }),
      ).getAllByRole("listitem"),
    ).toHaveLength(19);
  });

  it("leads to the other families of the world", async () => {
    window.history.replaceState(null, "", "?view=list");
    await show();
    await act(async () => {
      fireEvent.click(screen.getByRole("link", { name: "Family of Gale" }));
    });

    expect(
      screen.getByRole("heading", { name: "Family of Gale", level: 1 }),
    ).toBeInTheDocument();
  });

  it("shows what the page gives it when nobody has a family", async () => {
    wide = false;
    await show([]);
    expect(
      screen.getByText("No families are recorded yet."),
    ).toBeInTheDocument();
  });
});
