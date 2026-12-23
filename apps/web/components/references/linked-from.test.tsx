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

  it("names the kind and text of a quest and a conversation that link here", async () => {
    const record = {
      entityType: null,
      itemTypeSlug: null,
      parent: null,
    };
    vi.mocked(api).mockResolvedValue([
      {
        source: {
          ...record,
          model: "Quest",
          id: "quest-1",
          title: "The Quiet Relay",
          slug: "the-quiet-relay",
        },
        mentions: [{ field: "card.abc", snippet: "Meet Mira." }],
      },
      {
        source: {
          ...record,
          model: "Conversation",
          id: "conversation-1",
          title: "At the airlock",
          slug: "at-the-airlock",
        },
        mentions: [{ field: "line.def", snippet: "Mira sent me." }],
      },
    ]);

    render(
      <LinkedFromSection
        projectSlug="reach"
        targetModel="Entity"
        targetId="mira"
      />,
    );

    const [quest, conversation] = await screen.findAllByRole("listitem");
    expect(quest).toHaveTextContent("The Quiet RelayQuestCard:Meet Mira.");
    expect(conversation).toHaveTextContent(
      "At the airlockConversationLine:Mira sent me.",
    );
  });
});
