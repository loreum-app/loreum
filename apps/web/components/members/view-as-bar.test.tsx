import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(async () => undefined),
}));
import { VIEW_AS_HEADER, type MyWorldMembership } from "@loreum/types";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { ViewAsBar } from "./view-as-bar";

const assign = vi.fn();

function UnsavedText() {
  useUnsavedChangesGuard(true);
  return null;
}

const FEAST = { id: "feast", name: "The Feast", date: "Year 12" };

beforeEach(() => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("/timeline") ? [FEAST] : undefined,
  );
});

/** The requests apart from the one for the events to choose from. */
const otherCalls = () =>
  vi.mocked(api).mock.calls.filter(([path]) => !path.endsWith("/timeline"));

afterEach(() => {
  sessionStorage.clear();
  assign.mockReset();
  vi.mocked(api).mockClear();
  vi.unstubAllGlobals();
});

function previewOf(
  characters: MyWorldMembership["characters"],
  viewingAs: MyWorldMembership["viewingAs"] = {
    memberId: "member-mira",
    name: "Mira",
  },
): MyWorldMembership {
  return {
    world: {
      slug: "saltmere",
      name: "Saltmere",
      description: null,
      kind: "TABLETOP",
      theme: "loreum",
      ownerName: "Dana",
    },
    role: "PLAYER",
    isAdmin: false,
    status: "ACTIVE",
    characters,
    viewingAs,
    abilities: { comment: true, partyNotes: true, connectAi: false },
  };
}

const KAEL = { id: "kael", slug: "kael", name: "Kael" };

describe("ViewAsBar", () => {
  it("names the player and their characters", () => {
    render(<ViewAsBar projectSlug="saltmere" membership={previewOf([KAEL])} />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Viewing as Mira (Kael). Nothing you do here is saved.",
    );
  });

  it("names a player without characters on their own", () => {
    render(<ViewAsBar projectSlug="saltmere" membership={previewOf([])} />);

    expect(screen.getByRole("status")).toHaveTextContent(
      /^Viewing as Mira\. Nothing you do here is saved\.$/,
    );
  });

  it("stops viewing as the player and reloads the world on Stop", async () => {
    vi.stubGlobal("location", { ...window.location, assign });
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");
    render(<ViewAsBar projectSlug="saltmere" membership={previewOf([KAEL])} />);

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(sessionStorage.getItem("loreum:view-as:saltmere")).toBeNull();
    expect(otherCalls()).toEqual([
      [
        "/projects/saltmere/members/preview",
        {
          method: "DELETE",
          // Without the preview, or the API would refuse it.
          headers: { [VIEW_AS_HEADER]: "", "x-loreum-view-as-at": "" },
          signal: expect.any(AbortSignal),
        },
      ],
    ]);
    expect(assign.mock.calls).toEqual([["/projects/saltmere"]]);
  });

  it("keeps the preview on until the page is left, so nothing saves as the author", async () => {
    vi.stubGlobal("location", { ...window.location, assign });
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");
    let answer = () => {};
    render(<ViewAsBar projectSlug="saltmere" membership={previewOf([KAEL])} />);
    vi.mocked(api).mockImplementationOnce(
      () =>
        new Promise<undefined>(
          (resolve) => (answer = () => resolve(undefined)),
        ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(sessionStorage.getItem("loreum:view-as:saltmere")).toBe(
      "member-mira",
    );

    answer();
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(sessionStorage.getItem("loreum:view-as:saltmere")).toBeNull();
  });

  it("asks before Stop discards typed text, and keeps the preview on Stay", async () => {
    vi.stubGlobal("location", { ...window.location, assign });
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");
    render(
      <>
        <UnsavedText />
        <ViewAsBar projectSlug="saltmere" membership={previewOf([KAEL])} />
        <UnsavedChangesDialog />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stay" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(sessionStorage.getItem("loreum:view-as:saltmere")).toBe(
      "member-mira",
    );
    expect(otherCalls()).toEqual([]);
    expect(assign).not.toHaveBeenCalled();
  });

  const point = (name: string | RegExp) =>
    screen.findByRole("button", { name });

  it("loads the world afresh at the chosen event", async () => {
    vi.stubGlobal("location", { ...window.location, assign });
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");
    render(<ViewAsBar projectSlug="saltmere" membership={previewOf([KAEL])} />);

    fireEvent.click(await point(/^View the world at/));
    fireEvent.click(await point(/^The Feast/));

    await waitFor(() =>
      expect(assign.mock.calls).toEqual([["/projects/saltmere"]]),
    );
    expect(sessionStorage.getItem("loreum:view-as-at:saltmere")).toBe("feast");
    // The author may choose an event the player can't see.
    expect(vi.mocked(api).mock.calls[0]).toEqual([
      "/projects/saltmere/timeline",
      { headers: { [VIEW_AS_HEADER]: "", "x-loreum-view-as-at": "" } },
    ]);
  });

  it("goes back to the players' present when the event is cleared", async () => {
    vi.stubGlobal("location", { ...window.location, assign });
    sessionStorage.setItem("loreum:view-as:saltmere", "member-mira");
    sessionStorage.setItem("loreum:view-as-at:saltmere", "feast");
    render(<ViewAsBar projectSlug="saltmere" membership={previewOf([KAEL])} />);

    fireEvent.click(await point(/^View the world at/));
    fireEvent.click(await point("The players' present"));

    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(sessionStorage.getItem("loreum:view-as-at:saltmere")).toBeNull();
    expect(sessionStorage.getItem("loreum:view-as:saltmere")).toBe(
      "member-mira",
    );
  });

  it("offers no point in the story outside a tabletop world", () => {
    const preview = previewOf([]);
    render(
      <ViewAsBar
        projectSlug="saltmere"
        membership={{ ...preview, world: { ...preview.world, kind: "STORY" } }}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /View the world at/ }),
    ).toBeNull();
  });

  it("shows nothing for a member's own view of the world", () => {
    const { container } = render(
      <ViewAsBar projectSlug="saltmere" membership={previewOf([KAEL], null)} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
