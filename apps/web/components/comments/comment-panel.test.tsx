import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommentThreadsResponse } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { CommentPanel } from "./comment-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

// The rich text editor isn't what these tests are about; a textarea stands in.
vi.mock("@/components/references/reference-textarea", () => ({
  ReferenceTextarea: (props: {
    value: string;
    onValueChange: (value: string) => void;
    "aria-label"?: string;
  }) => (
    <textarea
      aria-label={props["aria-label"]}
      value={props.value}
      onChange={(e) => props.onValueChange(e.target.value)}
    />
  ),
}));

const mockedApi = vi.mocked(api);

const THREADS: CommentThreadsResponse = {
  target: {
    model: "Entity",
    id: "kael",
    name: "Kael",
    slug: "kael",
    entityType: "CHARACTER",
  },
  threads: [
    {
      id: "c1",
      author: { userId: "mira", name: "Mira", avatarUrl: null, role: "PLAYER" },
      audience: "AUTHORS",
      body: "Does Kael know the duke?",
      deleted: false,
      resolved: false,
      createdAt: "2026-12-18T10:00:00.000Z",
      editedAt: null,
      canEdit: true,
      canDelete: true,
      canResolve: true,
      replies: [
        {
          id: "c2",
          author: {
            userId: "ravi",
            name: "Ravi",
            avatarUrl: null,
            role: "AUTHOR",
          },
          audience: "AUTHORS",
          body: "Not yet.",
          deleted: false,
          resolved: false,
          createdAt: "2026-12-18T11:00:00.000Z",
          editedAt: null,
          canEdit: false,
          canDelete: false,
          canResolve: false,
        },
      ],
    },
  ],
  canComment: true,
};

function renderPanel() {
  return render(
    <CommentPanel
      projectSlug="saltmere"
      kind="TABLETOP"
      targetModel="Entity"
      targetId="kael"
      place="workspace"
    />,
  );
}

describe("CommentPanel", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("shows a GM-only thread with its answer and the writers' roles", async () => {
    mockedApi.mockImplementation(async (path) =>
      path.startsWith("/projects/saltmere/comments?") ? THREADS : {},
    );
    renderPanel();

    expect(
      await screen.findByText("Does Kael know the duke?"),
    ).toBeInTheDocument();
    expect(screen.getByText("Not yet.")).toBeInTheDocument();
    expect(screen.getByText("Player")).toBeInTheDocument();
    expect(screen.getByText("GM")).toBeInTheDocument();
    expect(screen.getAllByText("To the GM only")).toHaveLength(3);
  });

  it("posts a new comment to the GM only when that audience is chosen", async () => {
    mockedApi.mockImplementation(async (path) =>
      path.startsWith("/projects/saltmere/comments?")
        ? { ...THREADS, threads: [] }
        : {},
    );
    renderPanel();

    fireEvent.change(await screen.findByLabelText("Comment"), {
      target: { value: "Is the vial poison?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "To the GM only" }));
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() =>
      expect(mockedApi).toHaveBeenCalledWith("/projects/saltmere/comments", {
        method: "POST",
        body: JSON.stringify({
          targetModel: "Entity",
          targetId: "kael",
          body: "Is the vial poison?",
          audience: "AUTHORS",
        }),
      }),
    );
  });

  it("offers no comment box when the viewer can't comment", async () => {
    mockedApi.mockImplementation(async (path) =>
      path.startsWith("/projects/saltmere/comments?")
        ? { ...THREADS, canComment: false }
        : {},
    );
    renderPanel();

    expect(
      await screen.findByText(/you can't add one in this world right now/),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Comment")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reply" }),
    ).not.toBeInTheDocument();
  });

  it("shows nothing when the record's comments aren't readable", async () => {
    mockedApi.mockRejectedValue(new ApiError(404, {}, "Record not found"));
    const { container } = renderPanel();

    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
