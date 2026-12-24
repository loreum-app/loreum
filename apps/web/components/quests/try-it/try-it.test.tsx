import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Quest, StoryFact } from "@loreum/types";
import { api } from "@/lib/api";
import {
  conversationFixture,
  lineFixture,
  questFixture,
} from "@/lib/quests/conversations-test-fixtures";
import { listedFact, yesNo } from "@/lib/quests/test-fixtures";
import { TryConversation } from "./try-conversation";
import { TryQuest } from "./try-quest";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {};
  vi.mocked(api).mockImplementation(async (path: string) => {
    if (path === "/projects/reach/conversations/fenn-asks-for-help") {
      return conversationFixture();
    }
    if (path === "/projects/reach/story-facts") return [];
    return {};
  });
});

const log = () => screen.getByRole("log");
const choose = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const transcript = () =>
  [...log().children].map((entry) => entry.textContent).filter(Boolean);

function tryConversation(facts: StoryFact[] = []) {
  const onOpenChange = vi.fn();
  render(
    <TryConversation
      projectSlug="reach"
      conversation={conversationFixture()}
      facts={facts}
      open
      onOpenChange={onOpenChange}
    />,
  );
  return onOpenChange;
}

async function tryQuest(quest: Quest = questFixture()) {
  render(
    <TryQuest projectSlug="reach" quest={quest} open onOpenChange={() => {}} />,
  );
  await screen.findByRole("log");
}

describe("trying a conversation", () => {
  it("shows a note on a reply and lets it be chosen", () => {
    tryConversation();
    choose(/^Double the pay and we leave tonight\.\s*Persuasion 14 or higher$/);
    expect(log()).toHaveTextContent(
      "Half now. Half when I hear the relay tone.",
    );
    expect(log()).toHaveTextContent("Fenn owes double pay");
    expect(log()).toHaveTextContent("The conversation ends here.");
  });

  it("closes a reply whose fact something else changes, and says what is missing", () => {
    tryConversation([
      listedFact(yesNo("Persuasion 14 or higher"), {
        changedBy: [
          {
            kind: "quest",
            id: "other",
            name: "Other",
            slug: "other",
            part: { id: "x", text: "" },
            operator: "SET",
            value: true,
          },
        ],
      }),
    ]);
    const closed = screen.getByRole("button", { name: /^Double the pay/ });
    expect(closed).toHaveAttribute("aria-disabled", "true");
    expect(closed).toHaveTextContent("Closed until: Persuasion 14 or higher");
    const before = transcript();
    fireEvent.click(closed);
    expect(transcript()).toEqual(before);
  });

  it("goes back one step, and starts again", () => {
    tryConversation();
    const start = transcript();
    expect(
      screen.getByRole("button", { name: "Go back one step" }),
    ).toBeDisabled();
    choose("What do you think happened?");
    expect(
      screen.getByRole("button", { name: /^What do you think happened\?/ }),
    ).toHaveTextContent("Chosen before");
    choose("We’ll go.");
    choose("Go back one step");
    expect(log()).not.toHaveTextContent("Dock four");
    expect(log()).toHaveTextContent("Sable Orr happened.");
    choose("Restart");
    expect(transcript()).toEqual(start);
  });

  it("asks whether a check passed, and goes back to other replies", () => {
    render(
      <TryConversation
        projectSlug="reach"
        conversation={conversationFixture({
          lines: [
            lineFixture("LINE", "a", null, "I need help."),
            lineFixture("REPLY", "what", "a", "What happened?"),
            lineFixture("REPLY", "truth", "a", "The truth.", { sortOrder: 1 }),
            lineFixture("CHECK", "roll", "truth", "Charisma", {
              difficulty: "13",
            }),
            lineFixture("LINE", "no", "roll", "I told you.", {
              outcome: "FAIL",
            }),
          ],
        })}
        facts={[]}
        open
        onOpenChange={() => {}}
      />,
    );
    choose("The truth.");
    expect(screen.getByText("Roll Charisma 13")).toBeVisible();
    choose("They fail");
    expect(transcript().slice(-2)).toEqual([
      "Failed: Charisma 13",
      expect.stringContaining("I told you."),
    ]);
    expect(
      screen.getByRole("button", { name: "What happened?" }),
    ).toBeVisible();
  });

  it("asks whether a condition holds that the story doesn't settle", () => {
    render(
      <TryConversation
        projectSlug="reach"
        conversation={conversationFixture({
          lines: [
            lineFixture("LINE", "in", null, "You talk your way in.", {
              conditions: [
                {
                  fact: yesNo("Persuasion 14 or higher"),
                  operator: "EQUALS",
                  value: true,
                },
              ],
            }),
            lineFixture("LINE", "out", null, "The guard blocks you.", {
              sortOrder: 1,
            }),
          ],
        })}
        facts={[]}
        open
        onOpenChange={() => {}}
      />,
    );
    expect(
      screen.getByText(
        "The story doesn't say whether this is true: Persuasion 14 or higher",
      ),
    ).toBeVisible();
    choose("It isn't true");
    expect(transcript().slice(0, 2)).toEqual([
      "Not true: Persuasion 14 or higher",
      expect.stringContaining("The guard blocks you."),
    ]);
    choose("Go back one step");
    choose("It's true");
    expect(log()).toHaveTextContent("You talk your way in.");
  });

  it("closes from the header", () => {
    const onOpenChange = tryConversation();
    choose("Stop trying");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("trying a quest", () => {
  it("plays through a conversation, a step, and a choice to an ending", async () => {
    await tryQuest();
    choose("What do you think happened?");
    choose("We’ll go.");
    expect(log()).toHaveTextContent("Fly to Relay Nine");
    choose("Continue");
    expect(log()).toHaveTextContent("The airlock is sealed");
    choose("Answer the signal");
    expect(log()).toHaveTextContent("Relay restored");
    expect(log()).toHaveTextContent("The quest ends here.");
  });

  it("keeps a choice closed until the party has what it needs", async () => {
    await tryQuest();
    choose("We’ll go.");
    choose("Continue");
    expect(
      screen.getByRole("button", { name: /^Answer the signal/ }),
    ).toHaveTextContent("Closed until: The party has Sable’s cipher");
  });

  it("says which ending the quest doesn't connect yet", async () => {
    const quest = questFixture();
    await tryQuest({
      ...quest,
      paths: quest.paths.filter((path) => path.id !== "p-walks"),
    });
    choose("Find someone else.");
    expect(log()).toHaveTextContent(
      "The quest doesn't say what follows “Walks away” yet.",
    );
  });

  it("offers to load again when its conversations don't load", async () => {
    vi.mocked(api).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(
      <TryQuest
        projectSlug="reach"
        quest={questFixture()}
        open
        onOpenChange={() => {}}
      />,
    );
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("log")).toHaveTextContent("Relay Nine");
  });
});
