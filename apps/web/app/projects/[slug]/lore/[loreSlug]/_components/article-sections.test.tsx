import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoreArticle } from "@loreum/types";
import { api } from "@/lib/api";
import { InfoboxPanel, type InfoboxChange } from "./article-sections";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const article: LoreArticle = {
  secret: false,
  id: "lore-1",
  projectId: "project-1",
  title: "The Death Star Run",
  slug: "the-death-star-run",
  content: "Rebel pilots attack.",
  category: null,
  categoryId: null,
  parentArticleId: null,
  infobox: [],
  timelineEventId: null,
  eraId: null,
  timelineEvent: null,
  era: { id: "era-1", name: "Galactic Civil War", slug: "galactic-civil-war" },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(api).mockImplementation((async (url: string) => {
    if (url === "/projects/galaxy/timeline") {
      return [{ id: "event-1", name: "Battle of Yavin", date: "0 ABY" }];
    }
    if (url === "/projects/galaxy/timeline/eras") {
      return [
        { id: "era-1", name: "Galactic Civil War", slug: "galactic-civil-war" },
      ];
    }
    return [];
  }) as typeof api);
});

describe("Lore infobox panel", () => {
  it("saves the event an article is about and keeps its era", async () => {
    const onSave = vi.fn<(change: InfoboxChange) => Promise<void>>(
      async () => {},
    );
    render(
      <InfoboxPanel
        projectSlug="galaxy"
        article={article}
        categories={[]}
        extraRows={[]}
        draftKey="project-1/lore-1/infobox"
        onSave={onSave}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Edit infobox" }));
    });

    fireEvent.click(screen.getAllByRole("button", { name: "None" })[0]!);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: /Battle of Yavin/,
      }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });

    expect(onSave).toHaveBeenCalledWith({
      category: null,
      parentArticleSlug: null,
      timelineEventId: "event-1",
      eraSlug: "galactic-civil-war",
      infobox: [],
    });
  });
});
