import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { HistoryEntry, Project } from "@loreum/types";
import { ProjectProvider } from "@/lib/project-context";
import { actorDisplay, HistoryEntryItem } from "./history-entry";

function entry(overrides: Partial<HistoryEntry>): HistoryEntry {
  return {
    id: "entry1",
    createdAt: "2026-12-01T15:04:00.000Z",
    operation: "UPDATE",
    targetModel: "Entity",
    targetId: "cmx3tplpe002ke051l28yk2u7",
    operationId: null,
    batch: false,
    undoes: 1,
    restore: null,
    canRestoreBefore: false,
    undoing: false,
    import: null,
    undoneByEntryId: null,
    undoOfEntryId: null,
    reversible: true,
    actorType: "user",
    actorId: "user1",
    actorLabel: null,
    person: null,
    contributors: [],
    lastChangedAt: null,
    restorableTexts: [],
    beforeData: null,
    afterData: null,
    record: { kind: "character", name: "Brother Ostin" },
    summary: "Changed status from Alive to Deceased",
    changes: [
      {
        kind: "value",
        field: "status",
        label: "Status",
        summary: "Changed status from Alive to Deceased",
        before: "Alive",
        after: "Deceased",
      },
    ],
    ...overrides,
  };
}

describe("HistoryEntryItem", () => {
  it("shows the summary and the record, and never the record's id", () => {
    const { container } = render(
      <HistoryEntryItem entry={entry({})} showRecord />,
    );

    expect(
      screen.getByText("Changed status from Alive to Deceased"),
    ).toBeInTheDocument();
    expect(container).toHaveTextContent("Character: Brother Ostin");
    expect(container).toHaveTextContent("You");
    expect(container).not.toHaveTextContent("cmx3tplpe002ke051l28yk2u7");
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("leaves the record out on a record's own history", () => {
    const { container } = render(
      <HistoryEntryItem entry={entry({})} showRecord={false} />,
    );

    expect(container).not.toHaveTextContent("Brother Ostin");
  });

  it("lists each change under a summary of several", () => {
    render(
      <HistoryEntryItem
        entry={entry({
          summary: "Changed status and species",
          changes: [
            {
              kind: "value",
              field: "status",
              label: "Status",
              summary: "Changed status from Alive to Deceased",
              before: "Alive",
              after: "Deceased",
            },
            {
              kind: "value",
              field: "species",
              label: "Species",
              summary: "Changed species from Human to Synth",
              before: "Human",
              after: "Synth",
            },
          ],
        })}
        showRecord={false}
      />,
    );

    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "Changed status from Alive to Deceased",
      "Changed species from Human to Synth",
    ]);
  });

  it("reveals the words added and removed in long text on request", () => {
    render(
      <HistoryEntryItem
        entry={entry({
          summary: "Edited description",
          changes: [
            {
              kind: "text",
              field: "description",
              label: "Description",
              summary: "Edited description",
              before: "An archivist of the choir.",
              after: "A heretic of the choir.",
            },
          ],
        })}
        showRecord={false}
      />,
    );
    expect(document.querySelector("del")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show changes" }));

    expect(
      [...document.querySelectorAll("del")].map((el) => el.textContent),
    ).toEqual(["removed: An archivist"]);
    expect(
      [...document.querySelectorAll("ins")].map((el) => el.textContent),
    ).toEqual(["added: A heretic"]);
    expect(
      screen.getByRole("button", { name: "Hide changes" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("names everyone who wrote in a text, and when its last save was made", () => {
    const { container } = render(
      <HistoryEntryItem
        entry={entry({
          createdAt: new Date(2026, 11, 1, 15, 4).toISOString(),
          lastChangedAt: new Date(2026, 11, 1, 16, 10).toISOString(),
          person: { id: "dana", name: "Dana" },
          contributors: ["Dana", "Ravi", "Vela"].map((name) => ({
            id: name,
            name,
          })),
        })}
        showRecord={false}
      />,
    );

    expect(container).toHaveTextContent("Dana, Ravi, and Vela");
    expect(container).toHaveTextContent(/Dec 1, 2026.* 3:04 PM to 4:10 PM/);
  });

  it("offers Restore only for entries with an older version of a text", () => {
    const onRestore = vi.fn();
    const { rerender } = render(
      <HistoryEntryItem entry={entry({})} showRecord onRestore={onRestore} />,
    );
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();

    rerender(
      <HistoryEntryItem
        entry={entry({
          restorableTexts: [{ field: "description", label: "Description" }],
        })}
        showRecord
        onRestore={onRestore}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(onRestore).toHaveBeenCalledOnce();
  });

  it("offers Undo only for entries that can be undone", () => {
    const onUndo = vi.fn();
    const { rerender } = render(
      <HistoryEntryItem entry={entry({})} showRecord onUndo={onUndo} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);

    rerender(
      <HistoryEntryItem
        entry={entry({ undoneByEntryId: "entry2" })}
        showRecord
        onUndo={onUndo}
      />,
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.getByText("(undone)")).toBeInTheDocument();
  });

  it("offers no Undo in a read-only world", () => {
    const readOnlyWorld: Project = {
      id: "p1",
      name: "Ember Coast",
      slug: "ember-coast",
      description: null,
      visibility: "PRIVATE",
      ownerId: "u1",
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
      readOnlySince: "2026-12-01T00:00:00.000Z",
      createdAt: "2026-09-16T00:00:00.000Z",
      updatedAt: "2026-09-16T00:00:00.000Z",
    };

    render(
      <ProjectProvider value={{ project: readOnlyWorld, setProject: () => {} }}>
        <HistoryEntryItem entry={entry({})} showRecord onUndo={vi.fn()} />
      </ProjectProvider>,
    );

    expect(
      screen.getByText("Changed status from Alive to Deceased"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("offers no Undo to a member the owner's plan made read-only", () => {
    const world: Project = {
      id: "p1",
      name: "Ember Coast",
      slug: "ember-coast",
      description: null,
      visibility: "PRIVATE",
      ownerId: "u1",
      usePronouns: false,
      kind: "TABLETOP",
      playersSeePartySheets: true,
      playersSeeNpcSheets: false,
      playersSeeStoryboard: false,
      theme: "loreum",
      creditKind: "NONE",
      creditName: null,
      creditUrl: null,
      grandfathered: false,
      readOnlySince: null,
      createdAt: "2026-09-16T00:00:00.000Z",
      updatedAt: "2026-09-16T00:00:00.000Z",
    };

    render(
      <ProjectProvider
        value={{ project: world, setProject: () => {}, viewerReadOnly: true }}
      >
        <HistoryEntryItem entry={entry({})} showRecord onUndo={vi.fn()} />
      </ProjectProvider>,
    );

    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("offers to restore the world to before a change only where the API allows it", () => {
    const onRestoreWorld = vi.fn();
    const { rerender } = render(
      <HistoryEntryItem
        entry={entry({})}
        showRecord
        onRestoreWorld={onRestoreWorld}
      />,
    );
    const button = () =>
      screen.queryByRole("button", { name: "Restore world to before this" });
    expect(button()).toBeNull();

    rerender(
      <HistoryEntryItem
        entry={entry({ canRestoreBefore: true })}
        showRecord
        onRestoreWorld={onRestoreWorld}
      />,
    );
    fireEvent.click(button()!);

    expect(onRestoreWorld).toHaveBeenCalledOnce();
  });

  it("says that a restore took another one back", () => {
    render(
      <HistoryEntryItem
        entry={entry({
          canRestoreBefore: true,
          restore: {
            id: "restore2",
            at: "2026-12-02T10:00:00.000Z",
            opens: true,
            undoes: "2026-12-01T15:04:00.000Z",
          },
        })}
        showRecord
        onRestoreWorld={vi.fn()}
      />,
    );

    expect(screen.getByText(/^Undid the restore to Dec 1/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Restore again" }),
    ).toBeInTheDocument();
  });

  it("shows a restore of the world as one item that can be undone", () => {
    render(
      <HistoryEntryItem
        entry={entry({
          summary: "Restored the world to an earlier moment",
          reversible: false,
          canRestoreBefore: true,
          restore: {
            id: "restore1",
            at: "2026-12-01T15:04:00.000Z",
            opens: true,
            undoes: null,
          },
        })}
        showRecord
        onUndo={vi.fn()}
        onRestoreWorld={vi.fn()}
      />,
    );

    expect(screen.getByText(/^Restored the world to Dec/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Undo this restore" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
});

describe("actorDisplay", () => {
  const ravi = { id: "user-ravi", name: "Ravi" };

  it("names the person who made a change in the app", () => {
    expect(
      actorDisplay(
        entry({ actorType: "user", actorLabel: "ravi-1a2b", person: ravi }),
      ),
    ).toBe("Ravi");
  });

  it("names the person and the AI app for a change made through MCP", () => {
    expect(
      actorDisplay(
        entry({
          actorType: "oauth_connection",
          actorLabel: "Claude",
          person: ravi,
        }),
      ),
    ).toBe("Ravi via Claude");
  });

  it("shows only the key for an old entry whose key's creator is unknown", () => {
    expect(
      actorDisplay(entry({ actorType: "api_key", actorLabel: null })),
    ).toBe("API key");
  });
});
