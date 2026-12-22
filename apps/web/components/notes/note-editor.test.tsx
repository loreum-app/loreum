import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberNoteView, WorldKind } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { NoteEditor } from "./note-editor";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "ravi" } }),
}));

// The rich text editor isn't what these tests are about; a textarea stands in.
vi.mock("@/components/references/reference-textarea", () => ({
  ReferenceTextarea: (props: {
    id?: string;
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <textarea
      id={props.id}
      value={props.value}
      onChange={(e) => props.onValueChange(e.target.value)}
    />
  ),
}));

const mockedApi = vi.mocked(api);

const SESSION_NOTE: MemberNoteView = {
  id: "n1",
  audience: "PARTY",
  title: "Feast night",
  body: "We met the duke.",
  author: { userId: "mira", name: "Mira", avatarUrl: null, role: "PLAYER" },
  lastEditedBy: null,
  event: {
    model: "TimelineEvent",
    id: "feast",
    name: "The Feast",
    slug: null,
    entityType: null,
  },
  isSessionNote: true,
  sessionDate: "2026-12-12",
  isAddedToWorld: false,
  addedToWorld: null,
  createdAt: "2026-12-12T20:00:00.000Z",
  updatedAt: "2026-12-12T21:00:00.000Z",
  canEdit: true,
  canDelete: true,
  canAddToWorld: true,
};

function renderEditor(
  onSaved = vi.fn(),
  note: MemberNoteView = SESSION_NOTE,
  isAuthor = true,
  kind: WorldKind = "TABLETOP",
) {
  render(
    <NoteEditor
      projectSlug="saltmere"
      kind={kind}
      note={note}
      canWriteParty
      isAuthor={isAuthor}
      onSaved={onSaved}
      onDeleted={vi.fn()}
    />,
  );
  return onSaved;
}

describe("NoteEditor", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("asks about a session only in a tabletop game, or on a note that has one", () => {
    mockedApi.mockResolvedValue([]);
    const plain = { ...SESSION_NOTE, event: null, isSessionNote: false };

    renderEditor(vi.fn(), plain, true, "TABLETOP");
    expect(screen.getByLabelText("Played on")).toBeInTheDocument();
    cleanup();
    renderEditor(vi.fn(), plain, true, "VIDEO_GAME");
    expect(screen.queryByLabelText("Played on")).toBeNull();
    cleanup();
    renderEditor(vi.fn(), SESSION_NOTE, true, "VIDEO_GAME");
    expect(screen.getByLabelText("Played on")).toBeInTheDocument();
  });

  it("says someone else saved the note when the API refuses an edit of an older copy", async () => {
    mockedApi.mockImplementation(async (path, options) => {
      if (options?.method === "PATCH") {
        throw new ApiError(409, {}, "Conflict");
      }
      return path.endsWith("/timeline") ? [] : {};
    });
    renderEditor();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        /Someone else saved this note after you opened it/,
      ),
    ).toBeInTheDocument();
    const patch = mockedApi.mock.calls.find(
      ([, options]) => options?.method === "PATCH",
    );
    expect(JSON.parse(patch![1]!.body as string)).toMatchObject({
      baseUpdatedAt: "2026-12-12T21:00:00.000Z",
    });
  });

  it("adds a session note to its event's description", async () => {
    const added = {
      ...SESSION_NOTE,
      isAddedToWorld: true,
      addedToWorld: SESSION_NOTE.event,
    };
    mockedApi.mockImplementation(async (path) =>
      path.endsWith("/add-to-world") ? added : [],
    );
    const onSaved = renderEditor();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Add to The Feast's description",
      }),
    );

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(added));
    expect(mockedApi).toHaveBeenCalledWith(
      "/projects/saltmere/notes/n1/add-to-world",
      { method: "POST", body: JSON.stringify({ to: "event" }) },
    );
  });
  it("saves only the text of a session note whose event the writer can't see", async () => {
    mockedApi.mockImplementation(async (path, options) =>
      options?.method === "PATCH" ? SESSION_NOTE : [],
    );
    renderEditor(
      vi.fn(),
      {
        ...SESSION_NOTE,
        author: {
          userId: "ravi",
          name: "Ravi",
          avatarUrl: null,
          role: "PLAYER",
        },
        event: null,
      },
      false,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(mockedApi.mock.calls.some(([, o]) => o?.method === "PATCH")).toBe(
        true,
      ),
    );
    const patch = mockedApi.mock.calls.find(([, o]) => o?.method === "PATCH");
    expect(JSON.parse(patch![1]!.body as string)).toEqual({
      title: "Feast night",
      body: "We met the duke.",
      baseUpdatedAt: "2026-12-12T21:00:00.000Z",
    });
    expect(screen.getByText("An event you can't see")).toBeInTheDocument();
  });

  it("shows another member's party note as text with Delete for an admin who can't edit it", async () => {
    mockedApi.mockImplementation(async () => undefined);
    const onDeleted = vi.fn();
    render(
      <NoteEditor
        projectSlug="saltmere"
        kind="TABLETOP"
        note={{
          ...SESSION_NOTE,
          event: null,
          isSessionNote: false,
          sessionDate: null,
          canEdit: false,
          canDelete: true,
          canAddToWorld: false,
        }}
        canWriteParty
        isAuthor
        onSaved={vi.fn()}
        onDeleted={onDeleted}
      />,
    );

    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("We met the duke.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith("n1"));
    expect(mockedApi).toHaveBeenCalledWith("/projects/saltmere/notes/n1", {
      method: "DELETE",
    });
  });

  it("doesn't let another party member change the session", async () => {
    mockedApi.mockImplementation(async () => []);
    renderEditor(vi.fn(), SESSION_NOTE, false);

    expect(screen.getByLabelText("Played on")).toBeDisabled();
    expect(screen.queryByLabelText("Session about")).not.toBeInTheDocument();
  });
});
