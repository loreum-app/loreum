import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { api } from "@/lib/api";
import { OperatorAlertsPanel } from "./operator-alerts-panel";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const apiMock = vi.mocked(api);

describe("OperatorAlertsPanel", () => {
  beforeEach(() => {
    apiMock.mockReset();
  });

  it("turns alerts on at the sign-in email when the address is left empty", async () => {
    apiMock
      .mockResolvedValueOnce({
        enabled: false,
        email: null,
        signInEmail: "mara@example.com",
      })
      .mockResolvedValueOnce({
        enabled: true,
        email: null,
        signInEmail: "mara@example.com",
      });
    render(<OperatorAlertsPanel />);

    fireEvent.click(await screen.findByLabelText("Email me operator alerts"));
    fireEvent.click(screen.getByRole("button", { name: "Save alert setting" }));

    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(apiMock.mock.calls).toEqual([
      ["/admin/operator-alerts"],
      [
        "/admin/operator-alerts",
        {
          method: "PUT",
          body: JSON.stringify({ enabled: true, email: null }),
        },
      ],
    ]);
    expect(screen.getByLabelText("Send alerts to")).toHaveAttribute(
      "placeholder",
      "mara@example.com",
    );
  });

  it("shows the API's message when it refuses an address the browser accepted", async () => {
    const { ApiError } =
      await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
    apiMock
      .mockResolvedValueOnce({
        enabled: true,
        email: null,
        signInEmail: "mara@example.com",
      })
      .mockRejectedValueOnce(new ApiError(400, {}, "Enter an email address"));
    render(<OperatorAlertsPanel />);

    fireEvent.change(await screen.findByLabelText("Send alerts to"), {
      target: { value: "ops@localhost" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save alert setting" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter an email address",
    );
  });
});
