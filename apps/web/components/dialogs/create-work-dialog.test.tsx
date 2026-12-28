import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, WorldKind } from "@loreum/types";
import { api } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { CreateWorkDialog } from "./create-work-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const project: Project = {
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

const onOpenChange = vi.fn();

function openIn(kind: WorldKind) {
  render(
    <ProjectProvider
      value={{ project: { ...project, kind }, setProject: vi.fn() }}
    >
      <CreateWorkDialog
        open
        onOpenChange={onOpenChange}
        projectSlug="reach"
        onCreated={vi.fn()}
      />
      <UnsavedChangesDialog />
    </ProjectProvider>,
  );
  return screen.getByRole("dialog", { name: "New work" });
}

beforeEach(() => {
  onOpenChange.mockReset();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockResolvedValue({ id: "work-1" });
});

describe("choosing a new work's format", () => {
  it.each([
    ["STORY", "Novel"],
    ["TABLETOP", "Campaign"],
    ["VIDEO_GAME", "Game"],
  ] as const)("starts a %s world's work as a %s", (kind, format) => {
    const form = openIn(kind);

    expect(within(form).getByRole("radio", { checked: true })).toBe(
      within(form).getByRole("radio", { name: format }),
    );
  });

  it("says what each format calls its parts, and that the format can change later", () => {
    const formats = within(openIn("STORY")).getByRole("group", {
      name: "Format",
    });

    expect(formats).toHaveAccessibleDescription(
      "You can change the format later. Your outline and writing stay as they are.",
    );
    for (const [name, parts] of [
      ["Novel", "Chapters, with scenes in each"],
      ["Film", "Acts, with scenes in each"],
      ["TV season", "Episodes, with scenes in each"],
      ["Game", "Missions, with scenes in each"],
      ["Campaign", "Adventures, with scenes in each"],
    ] as const) {
      expect(
        within(formats).getByRole("radio", { name }),
      ).toHaveAccessibleDescription(parts);
    }
    expect(within(formats).getAllByRole("radio")).toHaveLength(5);
  });

  it("creates the work in the chosen format", async () => {
    const form = openIn("STORY");
    fireEvent.change(within(form).getByLabelText("Title"), {
      target: { value: "Season One" },
    });
    fireEvent.click(within(form).getByRole("radio", { name: "TV season" }));

    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    });

    expect(
      vi
        .mocked(api)
        .mock.calls.filter(([, init]) => init?.method === "POST")
        .map(([url, init]) => [url, JSON.parse(String(init?.body))]),
    ).toEqual([
      [
        "/projects/reach/storyboard/works",
        {
          title: "Season One",
          chronologicalOrder: 1,
          releaseOrder: 1,
          format: "TV_SEASON",
        },
      ],
    ]);
  });

  it("asks before closing once another format is chosen", async () => {
    const form = openIn("TABLETOP");
    fireEvent.click(within(form).getByRole("radio", { name: "Novel" }));

    fireEvent.keyDown(form, { key: "Escape" });

    expect(
      await screen.findByRole("dialog", { name: "Discard changes?" }),
    ).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
