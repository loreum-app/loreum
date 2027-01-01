import { useEffect, useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { ApiError, api } from "@/lib/api";
import { countDrafts, writeDraft } from "@/lib/drafts";
import { ProjectProvider } from "@/lib/project-context";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { ProjectThemeScope } from "@/lib/themes/project-theme-scope";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
  themeSnapshot,
} from "@/lib/themes/test-support";
import { ProjectDetailsPanel } from "./project-details-panel";
import { ProjectThemePanel } from "./project-theme-panel";
import { WorldCreditPanel } from "./world-credit-panel";

const router = { replace: vi.fn(), push: vi.fn() };

// The signed-in owner, so owner-only controls such as Delete world show.
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));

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
  usePronouns: false,
  kind: "STORY",
  playersSeePartySheets: true,
  playersSeeNpcSheets: false,
  playersSeeStoryboard: false,
  theme: "loreum",
  creditKind: "CUSTOM",
  creditName: "Ash",
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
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

  it("scrolls to the credit when the address names it", () => {
    const scrolledTo: string[] = [];
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this.id);
    };
    renderSettings(REACH).unmount();
    expect(scrolledTo).toEqual([]);

    window.location.hash = "#credit";
    renderSettings(REACH);
    expect(scrolledTo).toEqual(["credit"]);
    window.location.hash = "";
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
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

  it("drops a kept credit that saves as the credit already is", () => {
    // Typed as a custom name, then the kind was switched; only the kind saves.
    writeDraft("project-1/world-credit", {
      kind: "NONE",
      name: "Ash",
      url: "",
    });

    renderSettings({ ...REACH, creditKind: "NONE", creditName: null });

    expect(countDrafts()).toBe(0);
    expect(
      screen.queryByText("Restored unsaved changes from your last visit."),
    ).toBeNull();
  });

  it("drops kept project details that differ from the saved ones only in outer spaces", () => {
    writeDraft("project-1/project-details", {
      name: "Reach ",
      description: "",
      visibility: "PRIVATE",
    });

    renderSettings(REACH);

    expect(countDrafts()).toBe(0);
    expect(
      screen.getByLabelText("Name", { selector: "#project-name" }),
    ).toHaveValue("Reach");
  });

  it("removes every draft of the project when the project is deleted", async () => {
    writeDraft("project-1/entity-1/secrets", { secrets: "Unsaved" });
    writeDraft("project-1/work-1/scene-form", { values: {} });
    window.localStorage.setItem(
      "loreum:scene-draft:scene-1",
      JSON.stringify({
        text: "Unsaved scene",
        baseHash: "h",
        at: "t",
        projectId: "project-1",
      }),
    );
    writeDraft("project-2/entity-9/notes", { notes: "Another world" });
    const serveSettings = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(((url: string, init?: RequestInit) =>
      url === "/projects/reach" && init?.method === "DELETE"
        ? Promise.resolve(undefined)
        : serveSettings(url, init)) as typeof api);
    renderSettings(REACH);

    fireEvent.click(screen.getByRole("button", { name: "Delete world" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("World name"), {
      target: { value: "Reach" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Delete world" }),
      );
    });

    expect(router.replace.mock.calls).toEqual([["/projects"]]);
    expect(Object.keys({ ...window.localStorage })).toEqual([
      "loreum:section-draft:project-2/entity-9/notes",
    ]);
  });
});

const ASHEN: Project = {
  ...REACH,
  id: "project-2",
  name: "Ashen",
  slug: "ashen",
  creditKind: "NONE",
  creditName: null,
};

/**
 * The project workspace on the settings page: the layout holds the project,
 * applies its theme, and renders the plain-setting controls. `current()`
 * returns the project the layout holds.
 */
function renderWorkspace() {
  let held: Project = ASHEN;
  function Workspace() {
    const [project, setProject] = useState(ASHEN);
    useEffect(() => {
      held = project;
    }, [project]);
    return (
      <ProjectProvider value={{ project, setProject }}>
        <ProjectThemeScope slug={project.slug} theme={project.theme} />
        <ProjectDetailsPanel />
        <ProjectThemePanel />
      </ProjectProvider>
    );
  }
  render(<Workspace />);
  return { current: () => held };
}

function themeRadio(label: string) {
  return screen.getByRole("radio", { name: new RegExp(`^${label}`) });
}

/** A response the test releases when it chooses. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("the theme setting", () => {
  beforeEach(() => {
    resetThemeDom();
    installMatchMedia(false);
    installThemeRuntime("/projects/ashen/settings");
    vi.mocked(api).mockReset();
  });

  it("saves a new theme as soon as it is chosen", async () => {
    vi.mocked(api).mockResolvedValue({ ...ASHEN, theme: "fantasy" });
    const workspace = renderWorkspace();

    await act(async () => {
      fireEvent.click(themeRadio("Fantasy"));
    });

    expect(vi.mocked(api).mock.calls).toEqual([
      [
        "/projects/ashen",
        { method: "PATCH", body: JSON.stringify({ theme: "fantasy" }) },
      ],
    ]);
    expect(workspace.current()).toEqual({ ...ASHEN, theme: "fantasy" });
    expect(themeSnapshot()).toEqual({
      theme: "fantasy",
      lock: "light",
      pending: false,
      dark: false,
    });
  });

  it("puts the previous theme back when saving fails", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError(500, {}, "Server error"));
    const workspace = renderWorkspace();

    await act(async () => {
      fireEvent.click(themeRadio("Fantasy"));
    });

    expect(
      ["Loreum", "Flat", "Fantasy", "Console"].map((label) =>
        themeRadio(label).getAttribute("aria-checked"),
      ),
    ).toEqual(["true", "false", "false", "false"]);
    expect(screen.getByRole("alert")).toHaveTextContent("Server error");
    expect(workspace.current()).toEqual(ASHEN);
    expect(themeSnapshot().theme).toBe("loreum");
  });

  it("keeps both settings when two saves answer in reverse order", async () => {
    const pronounsResponse = deferred<Project>();
    const themeResponse = deferred<Project>();
    vi.mocked(api).mockImplementation(((_url: string, init?: RequestInit) =>
      String(init?.body).includes("usePronouns")
        ? pronounsResponse.promise
        : themeResponse.promise) as typeof api);
    const workspace = renderWorkspace();

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: "Use pronouns" }));
      fireEvent.click(themeRadio("Console"));
    });
    // The server saved pronouns first, so the theme answer carries both; the
    // older pronouns answer arrives last with the old theme.
    await act(async () => {
      themeResponse.resolve({ ...ASHEN, usePronouns: true, theme: "console" });
    });
    await act(async () => {
      pronounsResponse.resolve({ ...ASHEN, usePronouns: true });
    });

    expect(workspace.current()).toEqual({
      ...ASHEN,
      usePronouns: true,
      theme: "console",
    });
    expect(themeSnapshot()).toEqual({
      theme: "console",
      lock: "dark",
      pending: false,
      dark: true,
    });
  });
});
