import {
  act,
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
import { api, ApiError, apiWithHistoryEntry, send } from "@/lib/api";
import { HeaderSlotProvider } from "@/components/live/live-record";
import { showPeople, tellChanged } from "@/lib/testing/live-connection";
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
  send: vi.fn(),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));
vi.mock(
  "@/lib/live/live-connection",
  () => import("@/lib/testing/live-connection"),
);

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

/** The grid as the API has it at a path: each work has its own id. */
const gridAt = (path: string, grid = GRID): StoryGrid => {
  const slug = path.split("/").at(-2)!;
  return { ...grid, work: { ...grid.work, id: slug, slug } };
};

const screenIs = vi.hoisted(() => ({ mobile: false }));
vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => screenIs.mobile,
}));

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
  screenIs.mobile = false;
  push.mockReset();
  vi.mocked(api)
    .mockReset()
    .mockImplementation((path) =>
      Promise.resolve(
        path.endsWith("/grid")
          ? gridAt(path)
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
  vi.mocked(send).mockReset().mockResolvedValue({ notices: [] });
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

  describe("on a phone", () => {
    beforeEach(() => {
      screenIs.mobile = true;
    });

    it("shows a tapped cell in a drawer, where a character can be removed", async () => {
      await show();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByText(/^Select a cell/)).toBeNull();

      fireEvent.click(cell("Tobin, Lamps: In the scene, Steals the lamp"));

      const drawer = await screen.findByRole("dialog", { name: "Details" });
      const row = within(drawer).getByRole("region", { name: "Selected row" });
      expect(within(row).getByText("Steals the lamp")).toBeVisible();
      fireEvent.click(
        within(row).getByRole("button", { name: "Remove Tobin" }),
      );
      await waitFor(() =>
        expect(saved()).toEqual([
          [
            "/projects/reach/storyboard/scenes/s1",
            { removeCharacterSlugs: ["tobin"] },
          ],
        ]),
      );
    });

    it("opens the drawer again at a second tap on the cell, and changes nothing", async () => {
      await show();
      const tap = () => fireEvent.click(cell("Mira, Rain: Point of view"));
      tap();
      const drawer = await screen.findByRole("dialog", { name: "Details" });
      fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

      tap();

      expect(
        await screen.findByRole("dialog", { name: "Details" }),
      ).toBeVisible();
      expect(apiWithHistoryEntry).not.toHaveBeenCalled();
    });

    it("closes a chapter at a tap on it, without the drawer", async () => {
      await show();
      fireEvent.click(screen.getByRole("rowheader", { name: /Ebb/ }));

      expect(screen.queryByRole("rowheader", { name: /Lamps/ })).toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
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
      expect(send).toHaveBeenCalledWith(
        "/projects/reach/history/entry-1/undo",
        expect.objectContaining({ method: "POST" }),
      );
      expect(cell("Tobin, Rain: Not there")).toBeVisible();

      fireEvent.click(button("Redo"));
      await waitFor(() => expect(saved()).toHaveLength(2));
      expect(cell("Tobin, Rain: In the scene")).toBeVisible();
    });

    describe("when an undo or redo isn't answered with success", () => {
      const REFUSED = new ApiError(409, {}, "Someone changed this since.");
      const lasting = [
        ["the author has to sign in again", new ApiError(401, {}, "No")],
        ["the request took too long", new ApiError(408, {}, "No")],
        ["there were too many requests", new ApiError(429, {}, "No")],
        [
          "another change to the world was in progress",
          new ApiError(409, { code: "WORLD_BUSY" }, "No"),
        ],
        ["the API failed", new ApiError(500, {}, "No")],
      ] as const;
      const addTobin = async () => {
        await show();
        fireEvent.click(cell("Tobin, Rain: Not there"));
        fireEvent.click(button("Add Tobin"));
        await screen.findByText("Saves automatically");
      };
      const refuseUndo = (error: ApiError) =>
        vi.mocked(send).mockRejectedValue(error);
      const undo = async () => {
        fireEvent.click(button("Undo"));
        await screen.findByText("Saves automatically");
      };

      it.each(lasting)("can undo again when %s", async (_case, error) => {
        await addTobin();
        refuseUndo(error);
        await undo();

        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Couldn't undo that change.",
        );
        expect(button("Undo")).toBeEnabled();
      });

      it.each(lasting)("can redo again when %s", async (_case, error) => {
        await addTobin();
        await undo();
        await waitFor(() => expect(button("Redo")).toBeEnabled());
        vi.mocked(apiWithHistoryEntry).mockRejectedValue(error);
        fireEvent.click(button("Redo"));

        expect(await screen.findByRole("alert")).toHaveTextContent(
          "Couldn't redo that change.",
        );
        await screen.findByText("Saves automatically");
        expect(button("Redo")).toBeEnabled();
      });

      it("forgets an undo that the history refuses", async () => {
        await addTobin();
        refuseUndo(REFUSED);
        await undo();

        await waitFor(() => expect(button("Undo")).toBeDisabled());
      });
    });

    it("toggles once while Space is held", async () => {
      await show();
      press(["End", { ctrlKey: true }], " ", [" ", { repeat: true }]);

      expect(selected()).toBe("Tobin, Dawn: In the scene");
      await waitFor(() => expect(saved()).toHaveLength(1));
    });

    describe("after a co-author renamed the character", () => {
      const renamed = { id: "tobin", name: "Tobias", slug: "tobias" };
      const without = {
        ...GRID,
        characters: GRID.characters.filter(({ id }) => id !== "tobin"),
        parts: GRID.parts.map((part) => ({
          ...part,
          scenes: part.scenes.map((row) => ({
            ...row,
            characters: row.characters.filter(({ id }) => id !== "tobin"),
          })),
        })),
      };
      const withRenamed = {
        ...GRID,
        characters: GRID.characters.map((c) =>
          c.id === "tobin" ? { ...c, ...renamed } : c,
        ),
      };
      const answer = (grid: StoryGrid) =>
        vi
          .mocked(api)
          .mockImplementation((path) =>
            Promise.resolve(
              path.endsWith("/grid")
                ? gridAt(path, grid)
                : path.endsWith("/entities")
                  ? [{ ...renamed, type: "CHARACTER" }]
                  : {},
            ),
          );
      /** Leaves the page with Tobin remembered as a column. */
      const removeTobin = async () => {
        const { slug } = await show();
        fireEvent.click(cell("Tobin, Lamps: In the scene, Steals the lamp"));
        fireEvent.click(button("Remove Tobin"));
        await waitFor(() => expect(saved()).toHaveLength(1));
        cleanup();
        return slug;
      };

      it.each([
        ["still has a scene", withRenamed, "Tobias, 1"],
        ["has no scenes left", without, "Tobias, 0"],
      ])(
        "sends the new address when the column %s",
        async (_case, grid, heading) => {
          const slug = await removeTobin();
          answer(grid);
          await show(false, slug);
          await waitFor(() => expect(headings()).toContain(heading));

          fireEvent.click(cell("Tobias, Rain: Not there"));
          fireEvent.click(button("Add Tobias"));

          await waitFor(() =>
            expect(saved().at(-1)).toEqual([
              "/projects/reach/storyboard/scenes/s2",
              { addCharacterSlugs: ["tobias"] },
            ]),
          );
        },
      );

      it("sends the new address after the old one was refused", async () => {
        await show();
        fireEvent.click(cell("Tobin, Lamps: In the scene, Steals the lamp"));
        fireEvent.click(button("Remove Tobin"));
        await screen.findByText("Saves automatically");
        answer(without);
        vi.mocked(apiWithHistoryEntry).mockRejectedValueOnce(
          new ApiError(400, null, "Unknown entity slug"),
        );
        fireEvent.click(button("Add Tobin"));

        fireEvent.click(
          await screen.findByRole("button", { name: "Add Tobias" }),
        );

        await waitFor(() =>
          expect(saved().at(-1)).toEqual([
            "/projects/reach/storyboard/scenes/s1",
            { addCharacterSlugs: ["tobias"] },
          ]),
        );
      });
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

  describe("while others write in the world", () => {
    const GRID_PATH = /\/works\/[^/]+\/grid$/;
    const gridReads = () =>
      vi
        .mocked(api)
        .mock.calls.map(([path]) => path)
        .filter((path) => GRID_PATH.test(path));
    /** Opens the grid; the server then has what `stored` returns. */
    const openLive = async (stored: () => StoryGrid) => {
      let address = "low-water";
      vi.mocked(api).mockImplementation((path) => {
        const { work: now } = stored();
        address = now.slug;
        if (path.endsWith(`/works/${address}/grid`))
          return Promise.resolve(stored());
        if (GRID_PATH.test(path))
          return Promise.reject(new ApiError(404, null, "Work not found"));
        return Promise.resolve(path.endsWith("/works") ? [now] : []);
      });
      await act(async () => {
        render(
          <WorldProvider liveUpdates>
            <HeaderSlotProvider>
              {(slot) => (
                <>
                  <header>{slot}</header>
                  <StoryGridView projectSlug="reach" workSlug="low-water" />
                </>
              )}
            </HeaderSlotProvider>
          </WorldProvider>,
        );
      });
    };
    const rain = (characters: StoryGridScene["characters"]): StoryGrid => ({
      ...GRID,
      parts: GRID.parts.map((part) => ({
        ...part,
        scenes: part.scenes.map((s) =>
          s.id === "s2" ? { ...s, characters } : s,
        ),
      })),
    });

    it("shows a character that someone else adds to a scene", async () => {
      let stored = GRID;
      await openLive(() => stored);

      stored = rain([mira, { ...tobin, role: null }]);
      await act(async () => tellChanged());

      expect(cell("Tobin, Rain: In the scene")).toBeVisible();
    });

    it("keeps to the work after someone renames it", async () => {
      let stored = GRID;
      await openLive(() => stored);

      const work = { ...GRID.work, title: "High Water", slug: "high-water" };
      stored = { ...GRID, work };
      await act(async () => tellChanged());

      expect(
        screen.getByRole("heading", { level: 1, name: "High Water" }),
      ).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Back to the outline" }),
      ).toHaveAttribute("href", "/projects/reach/storyboard/works/high-water");
    });

    it("isn't read again when only a scene's text changes", async () => {
      await openLive(() => GRID);
      expect(gridReads()).toHaveLength(1);

      await act(async () => tellChanged(["s1"]));

      expect(gridReads()).toHaveLength(1);
    });

    it("waits for the author's own change before it shows theirs", async () => {
      let stored = GRID;
      await openLive(() => stored);
      let answer = () => {};
      vi.mocked(apiWithHistoryEntry).mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = () => resolve({ data: {}, historyEntryId: "entry-1" });
          }),
      );
      fireEvent.click(cell("Mira, Dawn: Not there"));
      await act(async () => fireEvent.click(button("Add Mira")));

      stored = rain([mira, { ...tobin, role: null }]);
      await act(async () => tellChanged());
      expect(gridReads()).toHaveLength(1);
      expect(cell("Tobin, Rain: Not there")).toBeVisible();

      await act(async () => answer());
      await waitFor(() =>
        expect(cell("Tobin, Rain: In the scene")).toBeVisible(),
      );
    });

    it("says who else has the work open, and when it is deleted", async () => {
      let deleted = false;
      await openLive(() => {
        if (deleted) throw new ApiError(404, null, "Work not found");
        return GRID;
      });
      await act(async () =>
        showPeople([
          {
            connectionId: "tab-mo",
            userId: "mo",
            name: "Mo",
            avatarUrl: null,
            mode: "edit",
          },
        ]),
      );
      expect(screen.getByRole("listitem", { name: /^Mo/ })).toBeVisible();

      deleted = true;
      await act(async () => tellChanged());

      expect(screen.getByRole("alert")).toHaveTextContent(
        "Someone deleted this while you had it open.",
      );
    });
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
