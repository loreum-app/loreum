import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { api } from "@/lib/api";
import { ProjectProvider } from "@/lib/project-context";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { ProjectDetailsPanel } from "./project-details-panel";
import { WorldCreditPanel } from "./world-credit-panel";

const router = { replace: vi.fn(), push: vi.fn() };

vi.mock("next/navigation", () => ({
  useRouter: () => router,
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
  creditKind: "CUSTOM",
  creditName: "Ash",
  creditUrl: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const RENAMED: Project = { ...REACH, name: "Far Reach", slug: "far-reach" };

/** The project layout, which holds the project the panels save. */
function ProjectLayout({
  initial,
  children,
}: {
  initial: Project;
  children: React.ReactNode;
}) {
  const [project, setProject] = useState(initial);
  return (
    <ProjectProvider value={{ project, setProject }}>
      {children}
    </ProjectProvider>
  );
}

/** The settings page's project panels, inside the project layout. */
function renderSettings(project: Project) {
  return render(
    <ProjectLayout initial={project}>
      <ProjectDetailsPanel />
      <WorldCreditPanel />
      <UnsavedChangesDialog />
    </ProjectLayout>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  router.replace.mockReset();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) => {
    if (url === "/projects/reach" && init?.method === "PATCH") {
      return Promise.resolve(RENAMED);
    }
    if (url.endsWith("/credit")) {
      return Promise.resolve(JSON.parse(String(init?.body)));
    }
    // The signed-in user's profile, for the credit preview.
    return Promise.reject(new Error("not served"));
  }) as typeof api);
});

describe("project settings", () => {
  it("keeps an unsaved credit through renaming the project, and shows it at the new address", async () => {
    const first = renderSettings(REACH);
    fireEvent.change(screen.getByDisplayValue("Ash"), {
      target: { value: "Ash and Ember" },
    });

    fireEvent.change(screen.getByDisplayValue("Reach"), {
      target: { value: "Far Reach" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    });
    expect(router.replace.mock.calls).toEqual([
      ["/projects/far-reach/settings"],
    ]);

    // The new address mounts the settings page again.
    first.unmount();
    renderSettings(RENAMED);

    expect(
      screen.getByLabelText("Name", { selector: "#world-credit-name" }),
    ).toHaveValue("Ash and Ember");
    expect(
      screen.getByLabelText("Name", { selector: "#project-name" }),
    ).toHaveValue("Far Reach");
    // Only the credit panel opened with restored edits.
    expect(
      screen
        .getAllByText("Restored unsaved changes from your last visit.")
        .map((note) => note.closest("section")?.id),
    ).toEqual(["credit"]);
  });

  it("forgets the unsaved credit once it is saved", async () => {
    const first = renderSettings(REACH);
    fireEvent.change(screen.getByDisplayValue("Ash"), {
      target: { value: "Ash and Ember" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save credit" }));
    });
    first.unmount();

    // The credit changed elsewhere since; the page shows it as stored.
    renderSettings({ ...REACH, creditName: "Cinder" });

    expect(
      screen.getByLabelText("Name", { selector: "#world-credit-name" }),
    ).toHaveValue("Cinder");
  });
});
