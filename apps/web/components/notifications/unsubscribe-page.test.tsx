import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";
import { UnsubscribePage } from "./unsubscribe-page";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(api).mockReset();
});

describe("UnsubscribePage", () => {
  it("turns the emails off only when the button is pressed, without the session", async () => {
    vi.mocked(api).mockImplementation(async (_path, options) => ({
      worldName: "Saltmere",
      off: options?.method === "POST",
    }));
    render(<UnsubscribePage token="lrmu_a.b.c" />);
    const button = await screen.findByRole("button", {
      name: "Turn off emails",
    });
    expect(vi.mocked(api).mock.calls).toEqual([
      ["/unsubscribe/lrmu_a.b.c/details", { credentials: "omit" }],
    ]);

    fireEvent.click(button);

    expect(await screen.findByText("Emails are off")).toBeInTheDocument();
    expect(vi.mocked(api).mock.calls.slice(1)).toEqual([
      ["/unsubscribe/lrmu_a.b.c", { method: "POST", credentials: "omit" }],
    ]);
  });

  it("offers the account page when the link doesn't work", async () => {
    vi.mocked(api).mockRejectedValue(new ApiError(404, {}, "Not found"));
    render(<UnsubscribePage token="lrmu_broken" />);

    expect(
      await screen.findByText(/This link doesn't work/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Go to email settings" }),
    ).toHaveAttribute("href", "/account#email-notifications");
  });
});
