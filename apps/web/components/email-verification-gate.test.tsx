import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { EmailVerificationGate } from "./email-verification-gate";

const replace = vi.fn();
let pathname = "/projects";
let user: { emailVerified: boolean } | null = null;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => pathname,
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user }),
}));

beforeEach(() => {
  replace.mockReset();
  pathname = "/projects";
});

describe("EmailVerificationGate", () => {
  it("sends an unverified account to the verification page", () => {
    user = { emailVerified: false };

    render(<EmailVerificationGate />);

    expect(replace).toHaveBeenCalledWith("/auth/verify-email");
  });

  it("leaves an unverified account on the verification page", () => {
    user = { emailVerified: false };
    pathname = "/auth/verify-email";

    render(<EmailVerificationGate />);

    expect(replace).not.toHaveBeenCalled();
  });

  it("leaves verified and signed-out visitors where they are", () => {
    for (const visitor of [{ emailVerified: true }, null]) {
      user = visitor;
      render(<EmailVerificationGate />);
    }

    expect(replace).not.toHaveBeenCalled();
  });
});
