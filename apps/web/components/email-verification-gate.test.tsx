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

    expect(replace).toHaveBeenCalledWith(
      "/auth/verify-email?return_to=%2Fprojects",
    );
  });

  it("asks the verification page to return to the page the account was on", () => {
    user = { emailVerified: false };
    pathname = "/projects/new";
    window.history.replaceState(null, "", "/projects/new?template=5e-campaign");

    render(<EmailVerificationGate />);

    expect(replace).toHaveBeenCalledWith(
      "/auth/verify-email?return_to=%2Fprojects%2Fnew%3Ftemplate%3D5e-campaign",
    );
    window.history.replaceState(null, "", "/");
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
