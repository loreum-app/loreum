import { useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@loreum/types";
import { ApiError, api } from "@/lib/api";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import {
  installMatchMedia,
  installThemeRuntime,
  resetThemeDom,
} from "@/lib/themes/test-support";
import { CreateProjectDialog } from "./create-project-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

const CREATED: Project = {
  id: "p2",
  name: "Second World",
  slug: "second-world",
  description: null,
  visibility: "PRIVATE",
  ownerId: "u1",
  usePronouns: false,
  theme: "loreum",
  creditKind: "NONE",
  creditName: null,
  creditUrl: null,
  grandfathered: false,
  readOnlySince: null,
  createdAt: "2026-09-16T00:00:00.000Z",
  updatedAt: "2026-09-16T00:00:00.000Z",
};

function renderDialog() {
  const onCreated = vi.fn();
  render(
    <CreateProjectDialog open onOpenChange={() => {}} onCreated={onCreated} />,
  );
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Second World" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  return { onCreated };
}

describe("CreateProjectDialog", () => {
  beforeEach(() => {
    mockedApi.mockReset();
    // The page's boot script installs the theme runtime the dialog uses.
    resetThemeDom();
    installMatchMedia(false);
    installThemeRuntime("/projects");
  });

  it("shows the server's own message when the API rejects the request", async () => {
    mockedApi.mockRejectedValueOnce(
      new ApiError(403, {}, "Your plan does not allow more projects."),
    );
    const { onCreated } = renderDialog();

    expect(
      await screen.findByText("Your plan does not allow more projects."),
    ).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("falls back to a generic message for failures that carry no API message", async () => {
    mockedApi.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderDialog();

    expect(
      await screen.findByText("Failed to create project"),
    ).toBeInTheDocument();
  });

  it("hands the created project to the caller on success", async () => {
    mockedApi.mockResolvedValueOnce(CREATED);
    const { onCreated } = renderDialog();

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(CREATED));
    expect(mockedApi).toHaveBeenCalledWith("/projects", {
      method: "POST",
      body: JSON.stringify({
        name: "Second World",
        description: undefined,
        visibility: "PRIVATE",
        theme: "loreum",
      }),
    });
  });

  it("sends the chosen theme with the new project", async () => {
    mockedApi.mockResolvedValueOnce({ ...CREATED, theme: "console" });
    const onCreated = vi.fn();
    render(
      <CreateProjectDialog
        open
        onOpenChange={() => {}}
        onCreated={onCreated}
      />,
    );
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Second World" },
    });
    fireEvent.click(screen.getByRole("radio", { name: /^Console/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(mockedApi.mock.calls).toEqual([
      [
        "/projects",
        {
          method: "POST",
          body: JSON.stringify({
            name: "Second World",
            description: undefined,
            visibility: "PRIVATE",
            theme: "console",
          }),
        },
      ],
    ]);
  });

  it("remembers the new world's theme so its workspace opens in it", async () => {
    mockedApi.mockResolvedValueOnce({ ...CREATED, theme: "fantasy" });
    const onCreated = vi.fn();
    render(
      <CreateProjectDialog
        open
        onOpenChange={() => {}}
        onCreated={onCreated}
      />,
    );
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Second World" },
    });
    fireEvent.click(screen.getByRole("radio", { name: /^Fantasy/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(JSON.parse(localStorage.getItem("loreum-project-themes")!)).toEqual({
      "second-world": "fantasy",
    });
  });

  it("reports a created world as created when its theme can't be remembered", async () => {
    // No boot script ran, and the runtime can't install without matchMedia.
    resetThemeDom();
    Reflect.deleteProperty(window, "__loreumTheme");
    Reflect.deleteProperty(window, "matchMedia");
    mockedApi.mockResolvedValueOnce(CREATED);
    const { onCreated } = renderDialog();

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(CREATED));
    expect(screen.queryByText("Failed to create project")).toBeNull();
    expect(screen.getByLabelText("Name")).toHaveValue("");
  });

  it("says once that visibility and theme can change later", () => {
    render(
      <CreateProjectDialog open onOpenChange={() => {}} onCreated={vi.fn()} />,
    );

    expect(
      screen.getAllByText(/later in settings/).map((line) => line.textContent),
    ).toEqual(["You can change the visibility and theme later in settings."]);
  });

  it("treats a changed theme as unsaved input", async () => {
    function Page() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <CreateProjectDialog
            open={open}
            onOpenChange={setOpen}
            onCreated={vi.fn()}
          />
          <UnsavedChangesDialog />
        </>
      );
    }
    render(<Page />);
    const form = screen.getByRole("dialog", { name: "New project" });
    fireEvent.click(within(form).getByRole("radio", { name: /^Fantasy/ }));

    fireEvent.keyDown(form, { key: "Escape" });
    const question = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    await act(async () => {
      fireEvent.click(within(question).getByRole("button", { name: "Stay" }));
    });

    expect(
      within(screen.getByRole("dialog", { name: "New project" }))
        .getByRole("radio", { name: /^Fantasy/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});
