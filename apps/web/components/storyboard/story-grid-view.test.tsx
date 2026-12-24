import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoryGrid, StoryGridScene } from "@loreum/types";
import { WorldProvider } from "@/components/quests/test-world";
import { api, ApiError, apiWithHistoryEntry } from "@/lib/api";
import { StoryGridView } from "./story-grid-view";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/projects/reach",
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
  apiWithHistoryEntry: vi.fn(),
}));

const scene = (
  id: string,
  title: string,
  rest: Partial<StoryGridScene> = {},
): StoryGridScene => ({
  id,
  title,
  draftStatus: "outline",
  characters: [],
  plotlines: [],
  plotPoints: [],
  places: [],
  ...rest,
});
const mira = { id: "mira", isPov: true, role: null };
const tobin = { id: "tobin", isPov: false, role: "Steals the lamp" };

const GRID: StoryGrid = {
  work: { id: "w", title: "Low Water", slug: "low-water", format: "NOVEL" },
  characters: [
    {
      id: "mira",
      name: "Mira",
      slug: "mira",
      type: "CHARACTER",
      itemTypeSlug: null,
    },
    {
      id: "tobin",
      name: "Tobin",
      slug: "tobin",
      type: "CHARACTER",
      itemTypeSlug: null,
    },
  ],
  plotlines: [
    { id: "flood", name: "The flood", slug: "the-flood" },
    { id: "debt", name: "The debt", slug: "the-debt" },
  ] as StoryGrid["plotlines"],
  places: [{ id: "pier", name: "Pier", slug: "pier" }],
  parts: [
    {
      id: "one",
      title: "Ebb",
      sequenceNumber: 1,
      scenes: [
        scene("s1", "Lamps", {
          characters: [mira, tobin],
          plotlines: ["flood"],
          places: ["pier"],
        }),
        scene("s2", "Rain", { characters: [mira] }),
      ],
      quests: [],
    },
    {
      id: "two",
      title: "Flow",
      sequenceNumber: 2,
      scenes: [scene("s3", "Dawn", { draftStatus: "final" })],
      quests: [],
    },
  ],
};

// jsdom has none, and its elements never change size.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    disconnect() {}
  },
);

let work = 0;
/** Each test opens a work of its own, as the page remembers its choices. */
const show = async (readOnly = false, slug = `work-${++work}`) => {
  render(
    <WorldProvider readOnly={readOnly}>
      <StoryGridView projectSlug="reach" workSlug={slug} />
    </WorldProvider>,
  );
  return { slug, grid: await screen.findByRole("grid") };
};
const cell = (name: string) => screen.getByRole("gridcell", { name });
const button = (name: string) => screen.getByRole("button", { name });
const headings = () =>
  screen.getAllByRole("columnheader").map((h) => h.getAttribute("aria-label"));
const selected = () => {
  const id = screen.getByRole("grid").getAttribute("aria-activedescendant")!;
  const found = document.getElementById(id)!;
  return found.getAttribute("aria-label") ?? found.textContent;
};
const press = (...keys: (string | [string, object])[]) => {
  for (const key of keys) {
    const [name, init] = typeof key === "string" ? [key, {}] : key;
    fireEvent.keyDown(screen.getByRole("grid"), { key: name, ...init });
  }
};
const saved = () =>
  vi
    .mocked(apiWithHistoryEntry)
    .mock.calls.map(([path, options]) => [
      path,
      JSON.parse(options!.body as string),
    ]);

beforeEach(() => {
  push.mockReset();
  vi.mocked(api)
    .mockReset()
    .mockImplementation((path) =>
      Promise.resolve(
        path.endsWith("/grid")
          ? GRID
          : path.endsWith("/entities")
            ? [
                {
                  id: "isolde",
                  name: "Isolde",
                  slug: "isolde",
                  type: "CHARACTER",
                },
                { id: "mill", name: "Mill", slug: "mill", type: "LOCATION" },
              ]
            : {},
      ),
    );
  let entry = 0;
  vi.mocked(apiWithHistoryEntry)
    .mockReset()
    .mockImplementation(() =>
      Promise.resolve({ data: {}, historyEntryId: `entry-${++entry}` }),
    );
});

describe("the story grid", () => {
  it("shows who is in each scene, and counts them for each chapter", async () => {
    await show();

    expect(headings()).toEqual([null, "Mira, 2", "Tobin, 1"]);
    expect(
      screen.getAllByRole("gridcell").map((c) => c.getAttribute("aria-label")),
    ).toEqual([
      "Mira in Ebb: 2 of 2",
      "Tobin in Ebb: 1 of 2",
      "Mira, Lamps: Point of view",
      "Tobin, Lamps: In the scene, Steals the lamp",
      "Mira, Rain: Point of view",
      "Tobin, Rain: Not there",
      "Mira in Flow: 0 of 1",
      "Tobin in Flow: 0 of 1",
      "Mira, Dawn: Not there",
      "Tobin, Dawn: Not there",
    ]);
  });

  it("says how long a character is absent, and goes to where it starts", async () => {
    await show();
    fireEvent.click(screen.getByRole("columnheader", { name: "Tobin, 1" }));

    const column = within(
      screen.getByRole("region", { name: "Selected column" }),
    );
    expect(column.getByText(/^2 scenes, to the end, from/)).toBeVisible();
    fireEvent.click(column.getByRole("button", { name: "Rain" }));

    expect(selected()).toBe("Tobin, Rain: Not there");
  });

  it("shows only the plotlines that no scene has", async () => {
    await show();
    fireEvent.click(button("Plotlines"));
    expect(headings()).toEqual([null, "The flood, 1", "The debt, 0"]);

    fireEvent.click(screen.getByRole("combobox", { name: "Which plotlines" }));
    const never = await screen.findByRole("option", { name: "Never appear" });
    // The list takes a mouse click only when it began on the option.
    fireEvent.pointerDown(never);
    fireEvent.click(never);

    await waitFor(() => expect(headings()).toEqual([null, "The debt, 0"]));
  });

  describe("with the keyboard", () => {
    it("moves through cells, scenes, and headings", async () => {
      await show();

      press("ArrowDown", "ArrowDown", "ArrowRight");
      expect(selected()).toBe("Mira, Lamps: Point of view");
      press("End");
      expect(selected()).toBe("Tobin, Lamps: In the scene, Steals the lamp");
      press(["End", { ctrlKey: true }]);
      expect(selected()).toBe("Tobin, Dawn: Not there");
      press("Home");
      expect(selected()).toBe("3Dawn");
      press(["Home", { ctrlKey: true }], "ArrowRight");
      expect(selected()).toBe("Mira, 2");
    });

    it("adds with Space, and opens a scene with Enter", async () => {
      await show();
      press(["End", { ctrlKey: true }], " ");

      expect(selected()).toBe("Tobin, Dawn: In the scene");
      await waitFor(() =>
        expect(saved()).toEqual([
          [
            "/projects/reach/storyboard/scenes/s3",
            { addCharacterSlugs: ["tobin"] },
          ],
        ]),
      );
      press("Enter");
      expect(push).toHaveBeenCalledWith(
        `/projects/reach/storyboard/works/work-${work}/scenes/s3`,
      );
    });

    it("closes a chapter with Enter, which keeps its counts", async () => {
      await show();
      press("ArrowDown", "Enter");

      expect(screen.queryByRole("rowheader", { name: /Lamps/ })).toBeNull();
      expect(cell("Mira in Ebb: 2 of 2")).toBeVisible();
    });
  });

  describe("changing a scene", () => {
    it("only selects a cell at the first click, and removes at the second", async () => {
      await show();
      fireEvent.click(cell("Mira, Rain: Point of view"));
      expect(apiWithHistoryEntry).not.toHaveBeenCalled();

      fireEvent.click(cell("Mira, Rain: Point of view"));

      expect(cell("Mira, Rain: Not there")).toBeVisible();
      await waitFor(() =>
        expect(saved()).toEqual([
          [
            "/projects/reach/storyboard/scenes/s2",
            { removeCharacterSlugs: ["mira"] },
          ],
        ]),
      );
    });

    it("undoes through the world's history, and makes the change again on redo", async () => {
      await show();
      fireEvent.click(cell("Tobin, Rain: Not there"));
      fireEvent.click(button("Add Tobin"));
      await screen.findByText("Saves automatically");

      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });

      await waitFor(() => expect(button("Redo")).toBeEnabled());
      expect(api).toHaveBeenCalledWith(
        "/projects/reach/history/entry-1/undo",
        expect.objectContaining({ method: "POST" }),
      );
      expect(cell("Tobin, Rain: Not there")).toBeVisible();

      fireEvent.click(button("Redo"));
      await waitFor(() => expect(saved()).toHaveLength(2));
      expect(cell("Tobin, Rain: In the scene")).toBeVisible();
    });

    it("takes a change back and says why when it isn't saved", async () => {
      vi.mocked(apiWithHistoryEntry).mockRejectedValue(
        new ApiError(404, null, "Scene not found"),
      );
      await show();
      fireEvent.click(cell("Tobin, Rain: Not there"));
      fireEvent.click(button("Add Tobin"));

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't save that change. Scene not found",
      );
      await waitFor(() => expect(cell("Tobin, Rain: Not there")).toBeVisible());
      expect(button("Undo")).toBeDisabled();
    });

    it("keeps the column when the last scene with a character loses them", async () => {
      await show();
      fireEvent.click(cell("Tobin, Lamps: In the scene, Steals the lamp"));
      fireEvent.click(button("Remove Tobin"));

      expect(headings()).toEqual([null, "Mira, 2", "Tobin, 0"]);
    });

    it("offers a character that no scene has as a column", async () => {
      await show();
      fireEvent.click(
        await screen.findByRole("button", { name: "Add a character" }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "Isolde" }));

      expect(headings()).toEqual([null, "Mira, 2", "Tobin, 1", "Isolde, 0"]);
    });

    it("isn't offered in a read-only world", async () => {
      await show(true);
      fireEvent.click(cell("Tobin, Rain: Not there"));
      fireEvent.click(cell("Tobin, Rain: Not there"));
      press(" ");

      expect(apiWithHistoryEntry).not.toHaveBeenCalled();
      for (const name of ["Add Tobin", "Undo", "Add a character"]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
      expect(screen.getByRole("link", { name: "Open scene" })).toBeVisible();
    });
  });

  it("is as it was left when the author comes back from a scene", async () => {
    const { slug } = await show();
    fireEvent.click(button("Places"));
    fireEvent.click(cell("Pier, Rain: Not there"));
    cleanup();

    await show(false, slug);

    expect(selected()).toBe("Pier, Rain: Not there");
  });

  it("renders only the cells in view of a long work", async () => {
    const people = Array.from({ length: 300 }, (_, i) => ({
      id: `p${i}`,
      name: `Person ${i}`,
      slug: `p${i}`,
      type: "CHARACTER",
      itemTypeSlug: null,
    }));
    const scenes = Array.from({ length: 500 }, (_, i) =>
      scene(`s${i}`, `Scene ${i}`, {
        characters: [{ id: `p${i % 300}`, isPov: false, role: null }],
      }),
    );
    const long = {
      ...GRID,
      characters: people,
      parts: [{ ...GRID.parts[0]!, scenes }],
    };
    vi.mocked(api).mockImplementation((path) =>
      Promise.resolve(path.endsWith("/grid") ? long : []),
    );
    const { grid } = await show();

    expect(grid).toHaveAttribute("aria-rowcount", "502");
    expect(grid).toHaveAttribute("aria-colcount", "301");
    expect(screen.getAllByRole("gridcell").length).toBeLessThan(1_500);
    press(["End", { ctrlKey: true }]);
    expect(selected()).toBe("Person 299, Scene 499: Not there");
  });
});
