import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationSettingsResponse } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { EmailNotificationsPanel } from "./email-notifications-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const SETTINGS: NotificationSettingsResponse = {
  emailsAvailable: true,
  worlds: [
    { projectId: "p1", slug: "saltmere", name: "Saltmere", level: "ALL" },
    { projectId: "p2", slug: "reach", name: "Reach", level: "REPLIES" },
  ],
};

beforeEach(() => {
  vi.mocked(api).mockReset();
});

const choiceFor = (world: string) =>
  screen.getByRole("combobox", { name: `Emails about ${world}` });

describe("EmailNotificationsPanel", () => {
  it("saves a world's choice and leaves the others", async () => {
    vi.mocked(api).mockImplementation(async (_path, options) =>
      options?.method === "PUT"
        ? { ...SETTINGS.worlds[0], level: "NONE" }
        : SETTINGS,
    );
    render(<EmailNotificationsPanel />);
    await screen.findByText("Saltmere");

    fireEvent.click(choiceFor("Saltmere"));
    const nothing = await screen.findByRole("option", { name: "Nothing" });
    fireEvent.pointerDown(nothing);
    fireEvent.click(nothing);

    await waitFor(() =>
      expect(choiceFor("Saltmere")).toHaveTextContent("Nothing"),
    );
    expect(choiceFor("Reach")).toHaveTextContent("Replies to me");
    expect(vi.mocked(api).mock.calls[1]).toEqual([
      "/notification-settings/p1",
      { method: "PUT", body: JSON.stringify({ level: "NONE" }) },
    ]);
  });

  it.each<[string, () => void]>([
    [
      "the server sends no email to users",
      () =>
        vi
          .mocked(api)
          .mockResolvedValue({ ...SETTINGS, emailsAvailable: false }),
    ],
    [
      "worlds can't be shared",
      () => vi.mocked(api).mockRejectedValue(new ApiError(404, {}, "No")),
    ],
  ])("shows nothing while %s", async (_when, answer) => {
    answer();
    const { container } = render(<EmailNotificationsPanel />);
    await waitFor(() => expect(api).toHaveBeenCalled());
    await Promise.resolve();

    expect(container).toBeEmptyDOMElement();
  });
});
