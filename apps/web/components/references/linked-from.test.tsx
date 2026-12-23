import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { LinkedFromSection } from "./linked-from";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

describe("Linked from", () => {
  it("calls a part of a work by the work's word for one", async () => {
    vi.mocked(api).mockResolvedValue([
      {
        source: {
          model: "Chapter",
          id: "chapter-1",
          title: "Pilot",
          slug: null,
          entityType: null,
          itemTypeSlug: null,
          parent: {
            model: "Work",
            id: "work-1",
            title: "Season One",
            slug: "season-one",
            format: "TV_SEASON",
          },
        },
        mentions: [{ field: "notes", snippet: "Introduce Mira." }],
      },
    ]);

    render(
      <LinkedFromSection
        projectSlug="reach"
        targetModel="Entity"
        targetId="mira"
      />,
    );

    expect(
      await screen.findByText("Episode in Season One"),
    ).toBeInTheDocument();
  });
});
