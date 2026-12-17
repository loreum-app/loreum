import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ConfirmSignupPage from "./page";

const replace = vi.fn();
const assign = vi.fn();
const apiCalls: [string, string][] = [];
let pending: object | null = null;
let redirectTo = "/projects";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

vi.mock("@/lib/api", () => ({
  api: async (path: string, options?: RequestInit) => {
    const method = options?.method ?? "GET";
    apiCalls.push([method, path]);
    if (path !== "/auth/pending-signup") throw new Error(`unexpected ${path}`);
    if (method === "GET") {
      if (!pending) throw new Error("404");
      return pending;
    }
    if (method === "POST") return { redirectTo };
    return undefined;
  },
}));

beforeEach(() => {
  replace.mockReset();
  assign.mockReset();
  apiCalls.length = 0;
  redirectTo = "/projects";
  pending = {
    provider: "google",
    email: "eowyn@rohan.example",
  };
  Object.defineProperty(window, "location", {
    value: { ...window.location, assign },
    writable: true,
  });
});

describe("ConfirmSignupPage", () => {
  it("asks whether to create a new account without naming how the existing account signs in", async () => {
    render(<ConfirmSignupPage />);

    expect(
      await screen.findByRole("heading", {
        name: "A Loreum account already uses this email",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Do you still want to create a new account with Google/)
        .textContent,
    ).toBe(
      "Do you still want to create a new account with Google for eowyn@rohan.example? It will be separate from the account you already have.",
    );
  });

  it("creates the account on confirmation and opens the page the API names", async () => {
    render(<ConfirmSignupPage />);
    await screen.findByText(/Do you still want/);

    fireEvent.click(
      screen.getByRole("button", { name: "Create a new account" }),
    );

    await waitFor(() => expect(assign).toHaveBeenCalledWith("/projects"));
    expect(apiCalls).toEqual([
      ["GET", "/auth/pending-signup"],
      ["POST", "/auth/pending-signup"],
    ]);
  });

  it("opens the user's worlds when the API names a page on another site", async () => {
    redirectTo = "/..//evil.example";
    render(<ConfirmSignupPage />);
    await screen.findByText(/Do you still want/);

    fireEvent.click(
      screen.getByRole("button", { name: "Create a new account" }),
    );

    await waitFor(() => expect(assign).toHaveBeenCalledWith("/projects"));
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("cancels without creating anything or suggesting a provider", async () => {
    render(<ConfirmSignupPage />);
    await screen.findByText(/Do you still want/);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/auth/signin?error=signup_cancelled",
      ),
    );
    expect(apiCalls).toEqual([
      ["GET", "/auth/pending-signup"],
      ["DELETE", "/auth/pending-signup"],
    ]);
  });

  it("says the sign-in expired when the API has none waiting", async () => {
    pending = null;

    render(<ConfirmSignupPage />);

    expect(
      await screen.findByRole("heading", { name: "This sign-in has expired" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create a new account" }),
    ).not.toBeInTheDocument();
  });
});
