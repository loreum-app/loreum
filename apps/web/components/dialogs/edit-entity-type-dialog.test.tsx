import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { EditEntityTypeDialog } from "./edit-entity-type-dialog";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const WEAPONS = {
  id: "type-1",
  name: "Weapons",
  slug: "weapons",
  description: null,
  icon: null,
  color: null,
  actsAsCharacter: false,
};

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(((url: string) => {
    if (url.endsWith("/deletion-impact")) {
      return Promise.resolve({
        entities: 2,
        relationships: 0,
        timelineEventLinks: 0,
        loreArticleLinks: 0,
        sceneAppearances: 0,
        tagLinks: 0,
      });
    }
    if (url === "/projects/reach/entities?type=ITEM&itemType=weapons") {
      return Promise.resolve([{ id: "entity-1" }, { id: "entity-2" }]);
    }
    return Promise.resolve(undefined);
  }) as typeof api);
});

describe("editing an entity type", () => {
  const edit = (hasQuests: boolean) =>
    render(
      <EditEntityTypeDialog
        open
        onOpenChange={() => {}}
        projectSlug="reach"
        entityType={WEAPONS}
        otherTypes={[]}
        hasQuests={hasQuests}
        onUpdated={() => {}}
        onDeleted={() => {}}
      />,
    );

  it("marks its records as characters", async () => {
    edit(true);
    fireEvent.click(
      screen.getByRole("switch", { name: "These are characters" }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    const [url, init] = vi.mocked(api).mock.calls.at(-1)!;
    expect(url).toBe("/projects/reach/entity-types/weapons");
    expect(JSON.parse(String(init!.body)).actsAsCharacter).toBe(true);
  });

  it("doesn't offer that in a world without quests", () => {
    edit(false);
    expect(screen.queryByRole("switch")).toBeNull();
  });
});

describe("deleting an entity type with its entities", () => {
  it("removes the drafts of the deleted entities and keeps other entities' drafts", async () => {
    for (const id of ["entity-1", "entity-2", "entity-3"]) {
      window.localStorage.setItem(
        `loreum:section-draft:project-1/${id}/notes`,
        JSON.stringify({ values: "Unsaved notes" }),
      );
    }
    const onDeleted = vi.fn();
    render(
      <EditEntityTypeDialog
        open
        onOpenChange={() => {}}
        projectSlug="reach"
        entityType={WEAPONS}
        otherTypes={[]}
        startWithDelete
        hasQuests
        onUpdated={() => {}}
        onDeleted={onDeleted}
      />,
    );
    fireEvent.change(
      await screen.findByLabelText(/to confirm/, { selector: "#eet-confirm" }),
      {
        target: { value: "Weapons" },
      },
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Delete type and 2 entities" }),
      );
    });

    expect(onDeleted).toHaveBeenCalled();
    expect(
      vi
        .mocked(api)
        .mock.calls.filter(([, init]) => init?.method === "DELETE")
        .map(([url]) => url),
    ).toEqual(["/projects/reach/entity-types/weapons?entities=delete"]);
    expect(Object.keys({ ...window.localStorage })).toEqual([
      "loreum:section-draft:project-1/entity-3/notes",
    ]);
  });
});
