import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import VerifyEmailPage from "./page";

const replace = vi.fn();
const refresh = vi.fn();
const logout = vi.fn();
const apiCalls: [string, string, string | undefined][] = [];
let user: { emailVerified: boolean } | null;
let verifyFails = false;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false, refresh, logout }),
}));

vi.mock("@/lib/api", () => {
  class ApiError extends Error {
    constructor(
      public status: number,
      public body: unknown,
    ) {
      super("api error");
    }
  }
  return {
    ApiError,
    api: async (path: string, options?: RequestInit) => {
      const method = options?.method ?? "GET";
      apiCalls.push([method, path, options?.body as string | undefined]);
      if (path === "/auth/email-verification" && method === "GET") {
        return {
          email: "frodo@shire.example",
          verified: false,
          codeSentAt: "2026-12-15T10:00:00.000Z",
        };
      }
      if (path === "/auth/email-verification/verify" && verifyFails) {
        throw new ApiError(400, {
          error: "code_wrong",
          message: "That code isn't right. Check the email and try again.",
        });
      }
      return undefined;
    },
  };
});

beforeEach(() => {
  replace.mockReset();
  refresh.mockReset();
  logout.mockReset();
  apiCalls.length = 0;
  user = { emailVerified: false };
  verifyFails = false;
});

describe("VerifyEmailPage", () => {
  it("names the address the code went to", async () => {
    render(<VerifyEmailPage />);

    expect(await screen.findByText("frodo@shire.example")).toBeInTheDocument();
  });

  it("verifies the code, reads the account again, and opens the worlds", async () => {
    render(<VerifyEmailPage />);
    await screen.findByText("frodo@shire.example");

    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "04 29 17" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/projects"));
    expect(apiCalls).toContainEqual([
      "POST",
      "/auth/email-verification/verify",
      JSON.stringify({ code: "042917" }),
    ]);
    expect(refresh).toHaveBeenCalled();
  });

  it("shows the API's reason when the code is wrong", async () => {
    verifyFails = true;
    render(<VerifyEmailPage />);
    await screen.findByText("frodo@shire.example");

    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "000000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That code isn't right. Check the email and try again.",
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends the code to a new address", async () => {
    render(<VerifyEmailPage />);
    await screen.findByText("frodo@shire.example");

    fireEvent.click(screen.getByRole("button", { name: "Change address" }));
    fireEvent.change(screen.getByLabelText("New email address"), {
      target: { value: "sam@shire.example" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Send a code to this address" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "We sent a code to your new address.",
    );
    expect(apiCalls).toContainEqual([
      "PUT",
      "/auth/email-verification/email",
      JSON.stringify({ email: "sam@shire.example" }),
    ]);
  });

  it("shows the address form in place of the code form and returns to the code on Cancel", async () => {
    render(<VerifyEmailPage />);
    await screen.findByText("frodo@shire.example");

    fireEvent.click(screen.getByRole("button", { name: "Change address" }));

    expect(screen.queryByLabelText("Code")).not.toBeInTheDocument();
    expect(screen.getByLabelText("New email address")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByLabelText("Code")).toBeInTheDocument();
    expect(
      screen.queryByLabelText("New email address"),
    ).not.toBeInTheDocument();
    expect(apiCalls.filter(([method]) => method !== "GET")).toEqual([]);
  });

  it("heads the address form with changing the address, and the code form with the code", async () => {
    render(<VerifyEmailPage />);
    await screen.findByText("frodo@shire.example");

    fireEvent.click(screen.getByRole("button", { name: "Change address" }));

    expect(
      screen.getByRole("heading", { name: "Change your email address" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("We'll send a new code to the address you enter."),
    ).toBeInTheDocument();
    expect(screen.queryByText("frodo@shire.example")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(
      screen.getByRole("heading", { name: "Check your email for a code" }),
    ).toBeInTheDocument();
  });

  it("returns a verified account to the page the gate sent it from", async () => {
    window.history.replaceState(
      null,
      "",
      `/auth/verify-email?return_to=${encodeURIComponent("/projects/new?template=5e-campaign")}`,
    );
    user = { emailVerified: true };

    render(<VerifyEmailPage />);

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/projects/new?template=5e-campaign",
      ),
    );
    window.history.replaceState(null, "", "/");
  });

  it("sends a verified account to its worlds instead of a page on another site", async () => {
    window.history.replaceState(
      null,
      "",
      `/auth/verify-email?return_to=${encodeURIComponent("//evil.example/")}`,
    );
    user = { emailVerified: true };

    render(<VerifyEmailPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/projects"));
    window.history.replaceState(null, "", "/");
  });

  it("sends a verified account to its worlds", async () => {
    user = { emailVerified: true };

    render(<VerifyEmailPage />);

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/projects"));
    expect(apiCalls).toEqual([]);
  });
});
