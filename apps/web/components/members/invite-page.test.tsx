import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InvitePreview } from "@loreum/types";
import { InvitePage } from "./invite-page";

const push = vi.fn();
const logout = vi.fn();
let user: {
  id: string;
  email: string;
  displayName: string;
  username: string;
  emailVerified: boolean;
} | null = null;
let preview: InvitePreview | null;
let providers = ["google", "discord", "linkedin"];

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false, logout }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async (path: string) => {
    if (path === "/auth/providers") return { providers };
    if (path === "/invites/lrmi_abc") {
      if (preview) return preview;
      const { ApiError } = await import("@/lib/api");
      throw new ApiError(
        404,
        { message: "This invite link doesn't exist." },
        "This invite link doesn't exist.",
      );
    }
    throw new Error(`unexpected ${path}`);
  },
}));

const MIRA = {
  id: "mira",
  email: "mira@example.com",
  displayName: "Mira Okafor",
  username: "mira",
  emailVerified: true,
};

function invitePreview(matchesYou: boolean | null): InvitePreview {
  return {
    world: { name: "Saltmere", kind: "TABLETOP" },
    role: "PLAYER",
    isAdmin: false,
    invitedBy: "Dana",
    character: null,
    state: "open",
    emailLock: { hint: "s•••@example.com", matchesYou },
    yourWorldSlug: null,
  };
}

beforeEach(() => {
  push.mockReset();
  logout.mockReset();
  user = null;
  providers = ["google", "discord", "linkedin"];
});

describe("InvitePage", () => {
  it("explains how to sign in with the invited address, naming only the providers that are on", async () => {
    preview = invitePreview(null);
    providers = ["google", "discord"];

    render(<InvitePage token="lrmi_abc" />);

    expect(
      await screen.findByText(/^To use s•••@example\.com/),
    ).toHaveTextContent(
      "To use s•••@example.com, choose a Google account with that address. You can also sign up with Discord and change the address on the page that asks for a code.",
    );
    expect(screen.queryByText(/LinkedIn/)).not.toBeInTheDocument();
  });

  it("says a newer invite email may have replaced a link that no longer exists", async () => {
    preview = null;

    render(<InvitePage token="lrmi_abc" />);

    expect(await screen.findByText(/newer invite email/)).toHaveTextContent(
      "This invite link doesn't exist. If you got a newer invite email, use the link in that one. Otherwise check that you copied all of it.",
    );
  });

  it("tells someone signed out which address the invite is for", async () => {
    preview = invitePreview(null);

    render(<InvitePage token="lrmi_abc" />);

    expect(
      await screen.findByText(
        /Sign in, or create a free account, with that address\./,
      ),
    ).toHaveTextContent(
      "This invite is for s•••@example.com. Sign in, or create a free account, with that address.",
    );
    expect(
      screen.getByRole("link", { name: "Create a free account" }),
    ).toHaveAttribute("href", "/auth/signup?return_to=%2Finvite%2Flrmi_abc");
  });

  it("tells another account the invite is for a different address and offers to sign out", async () => {
    user = MIRA;
    preview = invitePreview(false);

    render(<InvitePage token="lrmi_abc" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You're signed in as mira@example.com. Sign in with the Loreum account that uses s•••@example.com to accept it.",
    );
    expect(
      screen.queryByRole("button", { name: "Join Saltmere" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(logout).toHaveBeenCalled());
  });

  it("lets the invited account join", async () => {
    user = { ...MIRA, email: "sam@example.com" };
    preview = invitePreview(true);

    render(<InvitePage token="lrmi_abc" />);

    expect(
      await screen.findByRole("button", { name: "Join Saltmere" }),
    ).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("opens the world for someone who returns to an invite they already used", async () => {
    user = MIRA;
    preview = {
      ...invitePreview(true),
      state: "used_up",
      yourWorldSlug: "saltmere",
    };

    render(<InvitePage token="lrmi_abc" />);

    expect(
      await screen.findByRole("link", { name: "Open Saltmere" }),
    ).toHaveAttribute("href", "/projects/saltmere");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers signing in when someone signed out opens a used invite", async () => {
    preview = { ...invitePreview(null), state: "used_up" };

    render(<InvitePage token="lrmi_abc" />);

    expect(
      await screen.findByRole("link", { name: "sign in" }),
    ).toHaveAttribute("href", "/auth/signin?return_to=%2Finvite%2Flrmi_abc");
  });

  it("asks for a new link when the invite is from before invites named an address", async () => {
    preview = { ...invitePreview(null), state: "outdated", emailLock: null };

    render(<InvitePage token="lrmi_abc" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This invite link no longer works. Ask the person who sent it for a new one.",
    );
  });
});
