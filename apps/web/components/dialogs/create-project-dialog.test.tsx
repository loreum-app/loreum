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
import type { Project, WorldTemplateSummary } from "@loreum/types";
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
      await screen.findByText("Couldn't create the world."),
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
    expect(screen.queryByText("Couldn't create the world.")).toBeNull();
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
    const form = screen.getByRole("dialog", { name: "New world" });
    fireEvent.click(within(form).getByRole("radio", { name: /^Fantasy/ }));

    fireEvent.keyDown(form, { key: "Escape" });
    const question = await screen.findByRole("dialog", {
      name: "Discard changes?",
    });
    await act(async () => {
      fireEvent.click(within(question).getByRole("button", { name: "Stay" }));
    });

    expect(
      within(screen.getByRole("dialog", { name: "New world" }))
        .getByRole("radio", { name: /^Fantasy/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});

const CAMPAIGN: WorldTemplateSummary = {
  key: "5e-campaign",
  version: 1,
  name: "5e campaign",
  summary: "A tabletop campaign compatible with fifth edition.",
  attribution: "This work includes material from the SRD 5.2.1.",
  customTypes: [{ name: "Spells", icon: "sparkles", color: "#8b5cf6" }],
  firstEntities: [
    {
      type: "CHARACTER",
      kind: "Player character",
      prompt: "Who is in the party?",
      placeholder: "Type a name, then press Enter",
    },
    {
      type: "LOCATION",
      kind: "Town",
      prompt: "Where does the adventure start?",
      placeholder: "Type a place, then press Enter",
    },
  ],
};

describe("CreateProjectDialog with templates", () => {
  beforeEach(() => {
    mockedApi.mockReset();
    resetThemeDom();
    installMatchMedia(false);
    installThemeRuntime("/projects");
  });

  function renderWithTemplates() {
    const onCreated = vi.fn();
    render(
      <CreateProjectDialog
        open
        onOpenChange={() => {}}
        onCreated={onCreated}
        templates={[CAMPAIGN]}
      />,
    );
    return { onCreated };
  }

  function chooseCampaignAndName() {
    fireEvent.click(screen.getByRole("radio", { name: "5e campaign" }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Second World" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
  }

  it("shows a template's attribution once it is chosen", () => {
    renderWithTemplates();
    expect(
      screen.queryByText("This work includes material from the SRD 5.2.1."),
    ).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "5e campaign" }));

    expect(
      screen.getByText("This work includes material from the SRD 5.2.1."),
    ).toBeInTheDocument();
  });

  it("shows each URL in an attribution as a short link and keeps the wording", () => {
    render(
      <CreateProjectDialog
        open
        onOpenChange={() => {}}
        onCreated={vi.fn()}
        templates={[
          {
            ...CAMPAIGN,
            attribution:
              "Includes the SRD, available at https://www.dndbeyond.com/srd. Licensed under CC BY, available at https://creativecommons.org/licenses/by/4.0/legalcode.",
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("radio", { name: "5e campaign" }));

    const srd = screen.getByRole("link", { name: "dndbeyond.com/srd" });
    expect(srd.getAttribute("href")).toBe("https://www.dndbeyond.com/srd");
    const licence = screen.getByRole("link", {
      name: "creativecommons.org/licenses/by/4.0/legalcode",
    });
    expect(licence.getAttribute("href")).toBe(
      "https://creativecommons.org/licenses/by/4.0/legalcode",
    );
    expect(srd.parentElement?.textContent).toBe(
      "Includes the SRD, available at dndbeyond.com/srd. Licensed under CC BY, available at creativecommons.org/licenses/by/4.0/legalcode.",
    );
  });

  /** Types into a first-entry box and presses Enter. */
  function enterName(label: string, text: string) {
    const box = screen.getByLabelText(label);
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: "Enter" });
  }

  function entityCalls() {
    return mockedApi.mock.calls
      .filter(([path]) => path === "/projects/second-world/entities")
      .map(([, init]) => JSON.parse(String(init?.body)));
  }

  it("creates the world from the template, then each name entered, skipping repeats", async () => {
    mockedApi.mockImplementation(async (path) =>
      path === "/templates/5e-campaign/worlds" ? CREATED : {},
    );
    const { onCreated } = renderWithTemplates();
    chooseCampaignAndName();

    enterName("Who is in the party?", "Tamsin Reed");
    enterName("Who is in the party?", "  Brother Ash ");
    enterName("Who is in the party?", "tamsin reed");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(CREATED));
    expect(mockedApi.mock.calls).toEqual([
      [
        "/templates/5e-campaign/worlds",
        {
          method: "POST",
          body: JSON.stringify({
            name: "Second World",
            visibility: "PRIVATE",
            theme: "loreum",
          }),
        },
      ],
      [
        "/projects/second-world/entities",
        {
          method: "POST",
          body: JSON.stringify({
            type: "CHARACTER",
            name: "Tamsin Reed",
            kind: "Player character",
          }),
        },
      ],
      [
        "/projects/second-world/entities",
        {
          method: "POST",
          body: JSON.stringify({
            type: "CHARACTER",
            name: "Brother Ash",
            kind: "Player character",
          }),
        },
      ],
    ]);
  });

  it("shows each entered name as a chip and keeps Enter from creating the world", () => {
    renderWithTemplates();
    chooseCampaignAndName();

    const party = screen.getByLabelText("Who is in the party?");
    fireEvent.change(party, { target: { value: "Tamsin Reed" } });
    // false: the handler cancelled Enter's default, the form submission.
    expect(fireEvent.keyDown(party, { key: "Enter" })).toBe(false);

    expect(
      screen.getByRole("button", { name: "Remove Tamsin Reed" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Who is in the party?")).toHaveValue("");
    expect(mockedApi).not.toHaveBeenCalled();
  });

  it("splits a pasted list and names separated by commas into separate entries", async () => {
    mockedApi.mockImplementation(async (path) =>
      path === "/templates/5e-campaign/worlds" ? CREATED : {},
    );
    renderWithTemplates();
    chooseCampaignAndName();
    const party = screen.getByLabelText("Who is in the party?");

    fireEvent.paste(party, {
      clipboardData: { getData: () => "Tamsin Reed\nBrother Ash\n" },
    });
    fireEvent.change(party, { target: { value: "Mira Vale," } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(entityCalls()).toHaveLength(3));
    expect(entityCalls().map((body) => body.name)).toEqual([
      "Tamsin Reed",
      "Brother Ash",
      "Mira Vale",
    ]);
  });

  it("creates a name that was typed but not yet entered", async () => {
    mockedApi.mockImplementation(async (path) =>
      path === "/templates/5e-campaign/worlds" ? CREATED : {},
    );
    renderWithTemplates();
    chooseCampaignAndName();

    fireEvent.change(screen.getByLabelText("Where does the adventure start?"), {
      target: { value: "Phandalin" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(entityCalls()).toEqual([
        { type: "LOCATION", name: "Phandalin", kind: "Town" },
      ]),
    );
  });

  it("leaves out a name whose chip was removed", async () => {
    mockedApi.mockImplementation(async (path) =>
      path === "/templates/5e-campaign/worlds" ? CREATED : {},
    );
    const { onCreated } = renderWithTemplates();
    chooseCampaignAndName();
    enterName("Who is in the party?", "Tamsin Reed");
    enterName("Who is in the party?", "Brother Ash");

    fireEvent.click(screen.getByRole("button", { name: "Remove Tamsin Reed" }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(CREATED));
    expect(entityCalls()).toEqual([
      { type: "CHARACTER", name: "Brother Ash", kind: "Player character" },
    ]);
  });

  it("goes back to the details without losing them", () => {
    renderWithTemplates();
    chooseCampaignAndName();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(screen.getByLabelText("Name")).toHaveValue("Second World");
    expect(screen.getByRole("radio", { name: "5e campaign" })).toBeChecked();
  });

  it("keeps the created world and names the entries that couldn't be added", async () => {
    mockedApi.mockImplementation(async (path, init) => {
      if (path === "/templates/5e-campaign/worlds") return CREATED;
      if (String(init?.body).includes("Bad|Name")) {
        throw new ApiError(400, {}, "Names can't contain |.");
      }
      return {};
    });
    const { onCreated } = renderWithTemplates();
    chooseCampaignAndName();
    enterName("Where does the adventure start?", "Bad|Name");
    enterName("Where does the adventure start?", "Phandalin");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(
      await screen.findByText(
        "Your world was created, but some entries weren't added. Bad|Name: Names can't contain |.",
      ),
    ).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(mockedApi).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("button", { name: "Open world" }));
    expect(onCreated).toHaveBeenCalledWith(CREATED);
  });
});
