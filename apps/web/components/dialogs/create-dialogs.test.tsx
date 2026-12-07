import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import type { TimelineConfig } from "@/lib/timeline-dates";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { CreateApiKeyDialog } from "./create-api-key-dialog";
import { CreateEntityDialog } from "./create-entity-dialog";
import { CreateEraDialog } from "./create-era-dialog";
import { CreateLoreArticleDialog } from "./create-lore-article-dialog";
import { CreatePlotlineDialog } from "./create-plotline-dialog";
import { CreateProjectDialog } from "./create-project-dialog";
import { CreateRelationshipDialog } from "./create-relationship-dialog";
import { CreateTagDialog } from "./create-tag-dialog";
import { CreateTimelineEventDialog } from "./create-timeline-event-dialog";
import { CreateWorkDialog } from "./create-work-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const CONFIG: TimelineConfig = {
  timelineMode: "standard",
  timelineStart: 2040,
  timelineEnd: 2100,
  timelineLabelPrefix: null,
  timelineLabelSuffix: null,
  timelineBeforeZeroPrefix: null,
  timelineBeforeZeroSuffix: null,
  timelineZeroSide: "after",
};

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Each create dialog, its title, and a text field to type into. */
const DIALOGS: {
  title: string;
  field: string;
  render: (props: DialogProps) => React.ReactNode;
}[] = [
  {
    title: "New project",
    field: "Name",
    render: (props) => <CreateProjectDialog {...props} onCreated={vi.fn()} />,
  },
  {
    title: "New character",
    field: "Name",
    render: (props) => (
      <CreateEntityDialog
        {...props}
        projectSlug="reach"
        defaultType="CHARACTER"
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New timeline event",
    field: "Name",
    render: (props) => (
      <CreateTimelineEventDialog
        {...props}
        projectSlug="reach"
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New era",
    field: "Name",
    render: (props) => (
      <CreateEraDialog
        {...props}
        projectSlug="reach"
        config={CONFIG}
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New lore article",
    field: "Title",
    render: (props) => (
      <CreateLoreArticleDialog
        {...props}
        projectSlug="reach"
        categories={[]}
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New plotline",
    field: "Name",
    render: (props) => (
      <CreatePlotlineDialog
        {...props}
        projectSlug="reach"
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New work",
    field: "Title",
    render: (props) => (
      <CreateWorkDialog {...props} projectSlug="reach" onCreated={vi.fn()} />
    ),
  },
  {
    title: "New relationship",
    field: "Label",
    render: (props) => (
      <CreateRelationshipDialog
        {...props}
        projectSlug="reach"
        onCreated={vi.fn()}
      />
    ),
  },
  {
    title: "New tag",
    field: "Name",
    render: (props) => (
      <CreateTagDialog {...props} projectSlug="reach" onCreated={vi.fn()} />
    ),
  },
  {
    title: "Create API key",
    field: "Name",
    render: (props) => (
      <CreateApiKeyDialog {...props} projectSlug="reach" onCreated={vi.fn()} />
    ),
  },
];

/** A page with a button that opens the dialog, as the app's pages have. */
function Page({ dialog }: { dialog: (props: DialogProps) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <CustomTypesValueProvider
      value={{
        types: [],
        error: null,
        reload: vi.fn(),
        upsert: vi.fn(),
        remove: vi.fn(),
      }}
    >
      <button onClick={() => setOpen(true)}>Open</button>
      {dialog({ open, onOpenChange: setOpen })}
      <UnsavedChangesDialog />
    </CustomTypesValueProvider>
  );
}

function openDialog(title: string) {
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  return screen.getByRole("dialog", { name: title });
}

function pressEscape(dialog: HTMLElement) {
  fireEvent.keyDown(dialog, { key: "Escape" });
}

async function answer(choice: "Stay" | "Discard") {
  const question = await screen.findByRole("dialog", {
    name: "Discard changes?",
  });
  await act(async () => {
    fireEvent.click(within(question).getByRole("button", { name: choice }));
  });
}

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(((url: string) =>
    Promise.resolve(
      url.endsWith("/timeline-config") ? CONFIG : [],
    )) as typeof api);
});

describe.each(DIALOGS)(
  "the $title dialog",
  ({ title, field, render: dialog }) => {
    it("closes at once when nothing has been typed", () => {
      render(<Page dialog={dialog} />);

      pressEscape(openDialog(title));

      expect(
        screen.queryByRole("dialog", { name: "Discard changes?" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("dialog", { name: title }),
      ).not.toBeInTheDocument();
    });

    it("asks before closing with text typed in, and keeps the text on Stay", async () => {
      render(<Page dialog={dialog} />);
      const form = openDialog(title);
      fireEvent.change(within(form).getByLabelText(field), {
        target: { value: "Low Water" },
      });

      pressEscape(form);
      await answer("Stay");

      expect(
        within(screen.getByRole("dialog", { name: title })).getByLabelText(
          field,
        ),
      ).toHaveValue("Low Water");
    });

    it("closes and empties the form when the user chooses Discard", async () => {
      render(<Page dialog={dialog} />);
      const form = openDialog(title);
      fireEvent.change(within(form).getByLabelText(field), {
        target: { value: "Low Water" },
      });

      pressEscape(form);
      await answer("Discard");

      expect(
        screen.queryByRole("dialog", { name: title }),
      ).not.toBeInTheDocument();
      expect(within(openDialog(title)).getByLabelText(field)).toHaveValue("");
    });
  },
);

describe("creating from a dialog", () => {
  it("closes without asking once the work is created", async () => {
    vi.mocked(api).mockResolvedValueOnce({
      id: "work-1",
      title: "Low Water",
      _count: { chapters: 0 },
    });
    function WorkPage() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <CreateWorkDialog
            open={open}
            onOpenChange={setOpen}
            projectSlug="reach"
            onCreated={() => setOpen(false)}
          />
          <UnsavedChangesDialog />
        </>
      );
    }
    render(<WorkPage />);
    const form = screen.getByRole("dialog", { name: "New work" });
    fireEvent.change(within(form).getByLabelText("Title"), {
      target: { value: "Low Water" },
    });

    await act(async () => {
      fireEvent.click(within(form).getByRole("button", { name: "Create" }));
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
