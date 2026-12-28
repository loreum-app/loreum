import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoryCheckResult } from "@loreum/types";
import { WorldProvider } from "@/components/quests/test-world";
import { api } from "@/lib/api";
import { StoryCheckerSection } from "./story-checker-section";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const RESULT: StoryCheckResult = {
  questCount: 1,
  conversationCount: 2,
  cutShort: null,
  problems: [
    {
      kind: "never-true",
      certain: true,
      message: "Nothing makes Approval 5.",
      place: {
        kind: "quest",
        id: "relay",
        name: "Relay",
        slug: "relay",
        nodeId: "choice",
        pathId: "trade",
      },
    },
    {
      kind: "dead-end",
      certain: false,
      message: "The talk stops.",
      place: {
        kind: "conversation",
        id: "talk",
        name: "Meeting",
        slug: "meeting",
        lineId: "hello",
      },
    },
    {
      kind: "never-checked",
      certain: false,
      message: "Nothing checks Met Mira.",
      place: { kind: "fact", id: "mira", name: "Met Mira" },
    },
  ],
};

beforeEach(() => {
  vi.mocked(api).mockReset();
});

const show = (props: Partial<Parameters<typeof WorldProvider>[0]> = {}) =>
  render(
    <WorldProvider {...props}>
      <StoryCheckerSection />
    </WorldProvider>,
  );
const check = () =>
  fireEvent.click(screen.getByRole("button", { name: "Check the story" }));

describe("the story checker", () => {
  it("checks only when asked, and links each problem to its place", async () => {
    vi.mocked(api).mockResolvedValue(RESULT);
    show();
    expect(api).not.toHaveBeenCalled();
    check();
    const certain = within(
      await screen.findByRole("region", { name: "Problems" }),
    );
    expect(certain.getByText("Nothing makes Approval 5.")).toBeVisible();
    expect(
      certain.getByRole("link", { name: "Open in Relay" }),
    ).toHaveAttribute("href", "/projects/reach/quests/relay?part=trade");
    const possible = within(
      screen.getByRole("region", { name: "Possible problems" }),
    );
    expect(
      possible
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [
        "Open in Meeting",
        "/projects/reach/quests/conversations/meeting?part=hello",
      ],
      ["Open the fact", "/projects/reach/story-facts?part=mira"],
    ]);
  });

  it("says when the story was too large to check in full", async () => {
    vi.mocked(api).mockResolvedValue({
      ...RESULT,
      problems: [],
      cutShort: "story",
    });
    show();
    check();
    expect(await screen.findByRole("note")).toHaveTextContent(
      "too large to check in full",
    );
  });

  it("says that nothing was found", async () => {
    vi.mocked(api).mockResolvedValue({ ...RESULT, problems: [] });
    show();
    check();
    expect(await screen.findByRole("status")).toHaveTextContent(
      "No problems found in 1 quest and 2 conversations.",
    );
  });

  it("isn't offered to people who can't edit the world", () => {
    show({ readOnly: true });
    expect(screen.queryByRole("button", { name: /Check/ })).toBeNull();
  });
});
