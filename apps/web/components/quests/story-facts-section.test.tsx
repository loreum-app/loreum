import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoryFact } from "@loreum/types";
import { WorldProvider } from "@/components/quests/test-world";
import { api, ApiError } from "@/lib/api";
import { APPROVAL, listedFact, yesNo } from "@/lib/quests/test-fixtures";
import { StoryFactsSection } from "./story-facts-section";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/projects/reach/story-facts",
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const inMeeting = {
  kind: "conversation" as const,
  id: "talk",
  name: "Meeting",
  slug: "meeting",
  part: { id: "line-yes", text: "Yes." },
};
const APPROVAL_USED = listedFact(APPROVAL, {
  changedBy: [{ ...inMeeting, operator: "ADD", value: 2 }],
  checkedBy: [
    {
      kind: "quest",
      id: "relay",
      name: "Relay",
      slug: "relay",
      part: { id: "path-trade", text: "Trade" },
      operator: "AT_LEAST",
      value: 5,
    },
  ],
});
const KEY = listedFact(yesNo("Has the key"));

let facts: StoryFact[];
let sent: { method: string; path: string; body: unknown }[];

beforeEach(() => {
  facts = [APPROVAL_USED, KEY];
  sent = [];
  vi.mocked(api).mockImplementation(async (path, options) => {
    if (!options?.method) return facts as never;
    sent.push({
      method: options.method,
      path,
      body: options.body ? JSON.parse(String(options.body)) : null,
    });
    return KEY as never;
  });
});

async function show(
  props: Partial<Parameters<typeof WorldProvider>[0]> = { kind: "VIDEO_GAME" },
) {
  render(
    <WorldProvider {...props}>
      <StoryFactsSection />
    </WorldProvider>,
  );
  await screen.findByRole("heading", { name: /^Story facts/ });
}

const row = (name: string) => within(screen.getByRole("listitem", { name }));
async function act(name: string, action: string) {
  fireEvent.click(
    row(name).getByRole("button", { name: `Actions for “${name}”` }),
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
  return within(await screen.findByRole("dialog"));
}

describe("the story facts page", () => {
  it("lists each fact with its type and the places that change and check it", async () => {
    await show();
    const approval = row("Approval");
    expect(approval.getByText("Number")).toBeVisible();
    expect(approval.getByText("Starts at 0")).toBeVisible();
    expect(approval.getByText("in Meeting: goes up by 2")).toBeVisible();
    expect(approval.getByRole("link", { name: "Yes." })).toHaveAttribute(
      "href",
      "/projects/reach/quests/conversations/meeting?part=line-yes",
    );
    expect(approval.getByText("in Relay: is at least 5")).toBeVisible();
    expect(approval.getByRole("link", { name: "Trade" })).toHaveAttribute(
      "href",
      "/projects/reach/quests/relay?part=path-trade",
    );
    expect(row("Has the key").getAllByText("Nowhere yet")).toHaveLength(2);
  });

  it("creates a fact with a starting value of its type", async () => {
    await show();
    fireEvent.click(screen.getByRole("button", { name: "New fact" }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Name"), {
      target: { value: " Trust " },
    });
    fireEvent.click(dialog.getByRole("combobox", { name: "Type" }));
    const number = await screen.findByRole("option", { name: "Number" });
    // The list takes a mouse click only when it began on the option.
    fireEvent.pointerDown(number);
    fireEvent.click(number);
    const start = dialog.getByRole("textbox", {
      name: "When the story starts",
    });
    fireEvent.change(start, { target: { value: "some" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "The starting value must be a number.",
    );
    expect(sent).toEqual([]);
    fireEvent.change(start, { target: { value: "10" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: "POST",
          path: "/projects/reach/story-facts",
          body: {
            name: "Trust",
            type: "NUMBER",
            description: null,
            startValue: 10,
          },
        },
      ]),
    );
  });

  it("offers only facts of the same type to merge into", async () => {
    facts = [APPROVAL_USED, KEY, listedFact(yesNo("Owns the key"))];
    await show();
    const dialog = await act("Owns the key", "Merge into another fact");
    fireEvent.click(dialog.getByLabelText("Keep"));
    fireEvent.click(await screen.findByRole("button", { name: "Has the key" }));
    expect(screen.queryByRole("button", { name: "Approval" })).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Merge" }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: "POST",
          path: "/projects/reach/story-facts/Owns%20the%20key/merge",
          body: { intoFactId: "Has the key" },
        },
      ]),
    );
  });

  it("says where a fact is used instead of deleting it", async () => {
    await show();
    const dialog = await act("Approval", "Delete");
    expect(dialog.getByText("“Approval” is in use")).toBeVisible();
    expect(dialog.getByRole("link", { name: "Trade" })).toBeVisible();
    expect(dialog.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  it("offers no changes in a world that can only be read", async () => {
    await show({ readOnly: true });
    expect(screen.queryByRole("button", { name: /Actions/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "New fact" })).toBeNull();
  });

  it("asks the server for nothing when a player opens it", () => {
    render(
      <WorldProvider role="PLAYER">
        <StoryFactsSection />
      </WorldProvider>,
    );
    expect(
      screen.getByText("There are no story facts to show here."),
    ).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });

  it("offers to load again after a failure", async () => {
    vi.mocked(api).mockRejectedValueOnce(new ApiError(500, null, ""));
    render(
      <WorldProvider>
        <StoryFactsSection />
      </WorldProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("listitem", { name: "Approval" }),
    ).toBeVisible();
  });
});
