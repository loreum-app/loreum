import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FamilyTreePayload } from "@loreum/types";
import { WorldProvider } from "@/components/quests/test-world";
import { api, ApiError } from "@/lib/api";
import { familyOf, type TieLine } from "@/lib/family-tree/test-family";
import { tellChanged } from "@/lib/testing/live-connection";
import FamilyTreePage from "./page";

const readOnly = vi.hoisted(() => ({ value: false }));

vi.mock("@/lib/api", async (importOriginal) => {
  const mocked = vi.fn();
  return {
    ...(await importOriginal<typeof import("@/lib/api")>()),
    api: mocked,
    send: mocked,
    apiWithHistoryEntry: async (...args: unknown[]) => ({
      data: await mocked(...args),
      historyEntryId: "entry-1",
    }),
  };
});
vi.mock(
  "@/lib/live/live-connection",
  () => import("@/lib/testing/live-connection"),
);
vi.mock("next/navigation", () => ({
  useParams: () => ({ slug: "reach" }),
  usePathname: () => "/projects/reach/relationships/family",
}));
vi.mock("@/lib/project-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context")>()),
  useWorldReadOnly: () => readOnly.value,
  useProject: () => ({ project: { id: "project-1", slug: "reach" } }),
}));

const CLEO = {
  id: "cleo",
  slug: "cleo",
  name: "Cleo",
  type: "CHARACTER",
  imageUrl: null,
  imageCrop: null,
  character: { gender: "Female" },
};
const ADA = { ...CLEO, id: "ada", slug: "ada", name: "Ada" };

/** What the relationship is saved with, besides its two characters. */
let savedAs: object;
let family: FamilyTreePayload;
/** The family after an undo. */
let undone: TieLine[];
let requests: { path: string; method: string; body: unknown }[];

beforeEach(() => {
  readOnly.value = false;
  requests = [];
  savedAs = {
    kind: "general",
    label: "Mother of",
    targetLabel: "Daughter of",
    family: null,
  };
  family = familyOf([]);
  undone = [];
  localStorage.clear();
  window.history.replaceState(
    null,
    "",
    "/projects/reach/relationships/family?view=list",
  );
  window.matchMedia = () =>
    ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  vi.mocked(api).mockImplementation((async (
    path: string,
    init?: RequestInit,
  ) => {
    if (init?.method) {
      requests.push({
        path,
        method: init.method,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      if (path.endsWith("/undo")) {
        family = familyOf(undone);
        return undefined;
      }
      if (init.method === "DELETE") {
        family = familyOf(["Bram parent Cleo"]);
        return undefined;
      }
      family = familyOf(["Ada parent Cleo"]);
      return { id: "rel-1", ...savedAs, sourceEntity: ADA, targetEntity: CLEO };
    }
    if (path.endsWith("/family-tree")) return family;
    if (path.endsWith("/entities")) return [ADA, CLEO];
    if (/\/entities\/(old-)?cleo$/.test(path)) return CLEO;
    if (path.endsWith("/entities/broken")) {
      throw new ApiError(500, {}, "Try later.");
    }
    if (path.endsWith("/relationships")) return [];
    if (path.endsWith("/timeline-config")) return { timelineMode: "standard" };
    if (path.endsWith("/timeline")) return [];
    throw new ApiError(404, {}, `Not found: ${path}`);
  }) as typeof api);
});

async function open(query = "") {
  window.history.replaceState(null, "", `?view=list${query}`);
  await act(async () => {
    render(
      <WorldProvider liveUpdates>
        <FamilyTreePage />
      </WorldProvider>,
    );
  });
}

/** Adds Ada as a parent of Cleo, from Cleo's panel, which is open. */
async function addAda() {
  fireEvent.click(screen.getByRole("button", { name: "Add a parent of Cleo" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Add a parent of Cleo",
  });
  await act(async () => {
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Parent Choose a character" }),
    );
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Ada" }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
  });
}

describe("the workspace's family tree", () => {
  it("starts a family for a character without one, and undoes it", async () => {
    await open("&person=cleo");
    expect(
      await screen.findByRole("heading", { name: "Family of Cleo", level: 1 }),
    ).toBeInTheDocument();

    await addAda();

    expect(requests).toEqual([
      {
        path: "/projects/reach/relationships",
        method: "POST",
        body: {
          sourceEntitySlug: "ada",
          targetEntitySlug: "cleo",
          label: "Mother of",
          targetLabel: "Daughter of",
          kind: "general",
          meaning: null,
          family: null,
          description: null,
          start: null,
          end: null,
          secret: false,
        },
      },
    ]);
    expect(
      screen.getByText("Added Ada to the family of Cleo."),
    ).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    });

    expect(requests.at(-1)).toEqual({
      path: "/projects/reach/history/entry-1/undo",
      method: "POST",
      body: undefined,
    });
    expect(
      screen.queryByText("Added Ada to the family of Cleo."),
    ).not.toBeInTheDocument();
  });

  it("removes one parent from the panel, and undoes it", async () => {
    undone = ["Ada parent Cleo", "Bram parent Cleo"];
    family = familyOf(undone);
    await open("&person=cleo");
    fireEvent.click(
      await screen.findByRole("button", { name: "Open the family of Cleo" }),
    );
    const parents = () =>
      within(screen.getByRole("region", { name: "Parents" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent);
    expect(parents()).toEqual(["Ada", "Bram"]);

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Remove the relationship with Ada",
        }),
      );
    });
    expect(requests).toEqual([
      {
        path: "/projects/reach/relationships/tie-0",
        method: "DELETE",
        body: undefined,
      },
    ]);
    expect(parents()).toEqual(["Bram"]);
    expect(
      screen.getByText("Removed the relationship between Cleo and Ada."),
    ).toBeVisible();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    });
    expect(requests.at(-1)?.path).toBe("/projects/reach/history/entry-1/undo");
    expect(parents()).toEqual(["Ada", "Bram"]);
  });

  it("starts the first family from a character chosen on the empty page", async () => {
    await open();

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Start with Choose a character",
      }),
    );
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Cleo" }));
    });

    expect(
      await screen.findByRole("heading", { name: "Family of Cleo", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add a parent of Cleo" }),
    ).toBeInTheDocument();
  });

  it("shows a family that someone else adds", async () => {
    await open();
    expect(await screen.findByText("No families yet")).toBeInTheDocument();

    family = familyOf(["Ada parent Cleo"]);
    await act(async () => tellChanged());

    expect(screen.queryByText("No families yet")).not.toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Ada/ })).not.toEqual([]);
  });

  it("doesn't say someone joined a family when the saved relationship isn't one", async () => {
    savedAs = {
      kind: "general",
      label: "Rival of",
      targetLabel: "Rival of",
      family: null,
    };
    await open("&person=cleo");
    await screen.findByRole("heading", { name: "Family of Cleo", level: 1 });
    await addAda();

    expect(
      screen.getByText(
        "Added a relationship between Ada and Cleo. It isn't in the family tree, because it isn't set to mean family.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Added Ada to the family of Cleo."),
    ).not.toBeInTheDocument();
  });

  it("follows a former address, and says when a character can't load", async () => {
    family = familyOf(["Ada parent Cleo", "Gale parent Hugo"]);
    await open("&person=old-cleo");
    expect(
      await screen.findByRole("heading", { name: "Family of Cleo", level: 1 }),
    ).toBeInTheDocument();
    await act(async () => {
      window.history.replaceState(null, "", "?view=list&person=broken");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "That character's family couldn't load. Try later.",
    );
  });

  it("says how many labels are left out, at the button and without a family", async () => {
    family = { ...familyOf([]), unsettledLabels: 2 };
    await open();
    expect(
      await screen.findByRole("button", {
        name: "Your own labels 2 left out of the tree",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "2 labels between characters are left out, because Loreum doesn't know whether they mean family.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Say what they mean" }));
    expect(
      await screen.findByRole("dialog", { name: "Your own labels" }),
    ).toBeInTheDocument();
  });

  it("offers nothing to change in a world the reader can't edit", async () => {
    readOnly.value = true;
    family = familyOf(["Ada parent Cleo"]);
    await open();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open the family of Cleo" }),
    );

    const panel = screen.getByRole("complementary", { name: "Family of Cleo" });
    expect(
      within(panel)
        .getAllByRole("button")
        .map(
          (button) => button.getAttribute("aria-label") ?? button.textContent,
        ),
    ).toEqual(["Close", "Center the tree here", "Ada"]);
    expect(
      screen.queryByRole("button", { name: "Your own labels" }),
    ).not.toBeInTheDocument();
  });

  it("offers to try again when the tree can't load", async () => {
    vi.mocked(api).mockRejectedValueOnce(new ApiError(500, {}, "Try later."));
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The family tree couldn't load. Try later.",
    );
  });
});
