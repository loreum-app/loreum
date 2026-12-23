import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "@/lib/api";
import SignUpPage from "@/app/auth/signup/page";
import VerifyEmailPage from "@/app/auth/verify-email/page";
import { EmailVerificationGate } from "@/components/email-verification-gate";

// Someone without an account opens an invite link, signs up, verifies their
// address if Loreum asks, and comes back to the invite each step of the way.
const INVITE = "/invite/lrmi_abc";

const replace = vi.fn();
let pathname = INVITE;
let user: { emailVerified: boolean } | null = null;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user,
    loading: false,
    refresh: vi.fn(),
    logout: vi.fn(),
  }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async (path: string, options?: RequestInit) => {
    if (path === "/auth/providers") return { providers: ["google"] };
    if (path === "/auth/email-verification" && !options?.method) {
      return {
        email: "sam@example.com",
        verified: false,
        codeSentAt: "2026-12-21T10:00:00.000Z",
      };
    }
    if (path === "/auth/email-verification/verify") return undefined;
    throw new Error(`unexpected ${path}`);
  },
}));

beforeEach(() => {
  replace.mockReset();
  pathname = INVITE;
  user = null;
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("returning to an invite", () => {
  it("sends someone signed out of the code page to sign in and back to the invite", async () => {
    user = null;
    pathname = "/auth/verify-email";
    window.history.replaceState(
      null,
      "",
      `/auth/verify-email?return_to=${encodeURIComponent(INVITE)}`,
    );

    render(<VerifyEmailPage />);

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/auth/signin?return_to=%2Finvite%2Flrmi_abc",
      ),
    );
  });

  it("signs up with the invite as the page to return to", async () => {
    window.history.replaceState(
      null,
      "",
      `/auth/signup?return_to=${encodeURIComponent(INVITE)}`,
    );

    render(<SignUpPage />);

    const google = await screen.findByRole("link", {
      name: "Continue with Google",
    });
    expect(google.getAttribute("href")).toBe(
      `${API_URL}/auth/google?return_to=%2Finvite%2Flrmi_abc`,
    );
  });

  it("sends a new account that must verify its address from the invite to the code page and back", async () => {
    user = { emailVerified: false };
    window.history.replaceState(null, "", INVITE);

    render(<EmailVerificationGate />);

    expect(replace).toHaveBeenCalledWith(
      "/auth/verify-email?return_to=%2Finvite%2Flrmi_abc",
    );

    replace.mockReset();
    pathname = "/auth/verify-email";
    window.history.replaceState(
      null,
      "",
      `/auth/verify-email?return_to=${encodeURIComponent(INVITE)}`,
    );
    render(<VerifyEmailPage />);
    await screen.findByText("sam@example.com");
    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "042917" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith(INVITE));
  });
});
