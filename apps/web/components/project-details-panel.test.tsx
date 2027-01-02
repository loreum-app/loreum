import { useEffect, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { api } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { ProjectDetailsPanel } from "./project-details-panel";

// The signed-in owner, so owner-only controls such as Delete world show.
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const REACH: Project = {
  id: "project-1",
  name: "Reach",
  slug: "reach",
  description: null,
  visibility: "PRIVATE",
  ownerId: "user-1",
  usePronouns: false,
  kind: "STORY",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
});

describe("ProjectDetailsPanel", () => {
  it("lets the owner of a read-only world show it to fewer people, and change nothing else", async () => {
    const readOnly: Project = {
      ...REACH,
      visibility: "UNLISTED",
      readOnlySince: "2027-02-01T00:00:00.000Z",
    };
    vi.mocked(api).mockResolvedValue({ ...readOnly, visibility: "PRIVATE" });
    render(
      <ProjectProvider value={{ project: readOnly, setProject: vi.fn() }}>
        <ProjectDetailsPanel />
      </ProjectProvider>,
    );
    expect(screen.getByLabelText("Name")).toBeDisabled();

    await act(async () => {
      fireEvent.click(screen.getByLabelText("Visibility"));
    });
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Private", "Unlisted"]);
    const option = screen.getByRole("option", { name: "Private" });
    // The list takes a mouse click only when it began on the option.
    await act(async () => {
      fireEvent.pointerDown(option);
      fireEvent.click(option);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    });

    expect(vi.mocked(api).mock.calls).toEqual([
      [
        "/projects/reach",
        {
          method: "PATCH",
          body: JSON.stringify({ visibility: "PRIVATE" }),
        },
      ],
    ]);
  });

  it("turning on Use pronouns sends usePronouns and updates the project", async () => {
    const updated: Project = { ...REACH, usePronouns: true };
    vi.mocked(api).mockResolvedValue(updated);
    let held = REACH;
    function Workspace() {
      const [project, setProject] = useState(REACH);
      useEffect(() => {
        held = project;
      }, [project]);
      return (
        <ProjectProvider value={{ project, setProject }}>
          <ProjectDetailsPanel />
        </ProjectProvider>
      );
    }
    render(<Workspace />);

    const toggle = screen.getByRole("switch", { name: "Use pronouns" });
    expect(toggle).toHaveAccessibleDescription(
      "Give characters a pronouns field.",
    );
    expect(toggle).not.toBeChecked();

    await act(async () => {
      fireEvent.click(toggle);
    });

    expect(vi.mocked(api).mock.calls).toEqual([
      [
        "/projects/reach",
        { method: "PATCH", body: JSON.stringify({ usePronouns: true }) },
      ],
    ]);
    expect(held).toEqual(updated);
    expect(toggle).toBeChecked();
  });
});
