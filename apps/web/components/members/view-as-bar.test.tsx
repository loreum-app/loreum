import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(async () => undefined),
}));
import type { MyWorldMembership } from "@loreum/types";
import { ViewAsBar } from "./view-as-bar";

const assign = vi.fn();

afterEach(() => {
  sessionStorage.clear();
  assign.mockReset();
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
    expect(vi.mocked(api).mock.calls).toEqual([
      ["/projects/saltmere/members/preview", { method: "DELETE" }],
    ]);
    expect(assign.mock.calls).toEqual([["/projects/saltmere"]]);
  });

  it("shows nothing for a member's own view of the world", () => {
    const { container } = render(
      <ViewAsBar projectSlug="saltmere" membership={previewOf([KAEL], null)} />,
    );

    expect(container).toBeEmptyDOMElement();
  });
});
