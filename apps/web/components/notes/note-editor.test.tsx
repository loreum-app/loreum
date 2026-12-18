import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MemberNoteView } from "@loreum/types";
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
  addedToWorld: null,
  createdAt: "2026-12-12T20:00:00.000Z",
  updatedAt: "2026-12-12T21:00:00.000Z",
  canEdit: true,
  canDelete: true,
  canAddToWorld: true,
};

function renderEditor(onSaved = vi.fn()) {
  render(
    <NoteEditor
      projectSlug="saltmere"
      kind="GAME"
      note={SESSION_NOTE}
      canWriteParty
      isAuthor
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
    const added = { ...SESSION_NOTE, addedToWorld: SESSION_NOTE.event };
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
});
