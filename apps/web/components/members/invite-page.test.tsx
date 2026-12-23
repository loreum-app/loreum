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
let refusal: string | null = null;
let requests: { path: string; body: unknown }[] = [];

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user, loading: false, logout }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async (path: string, options?: RequestInit) => {
    if (options?.method === "POST") {
      requests.push({ path, body: options.body });
      if (path.endsWith("/code")) return undefined;
      if (refusal) {
        const { ApiError } = await import("@/lib/api");
        throw new ApiError(400, { message: refusal }, refusal);
      }
      return { projectSlug: "saltmere", role: "PLAYER" };
    }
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

function invitePreview(
  matchesYou: boolean | null,
  code: { canEmailCode?: boolean; codeSent?: boolean } = {},
): InvitePreview {
  return {
    world: { name: "Saltmere", kind: "TABLETOP" },
    role: "PLAYER",
    isAdmin: false,
    invitedBy: "Dana",
    character: null,
    state: "open",
    emailLock: {
      hint: "s•••@example.com",
      matchesYou,
      canEmailCode: true,
      codeSent: false,
      ...code,
    },
    yourWorldSlug: null,
  };
}

beforeEach(() => {
  push.mockReset();
  logout.mockReset();
  user = null;
  refusal = null;
  requests = [];
});

describe("InvitePage", () => {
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
        /Sign in, or create a free account, to accept it\./,
      ),
    ).toHaveTextContent(
      "This invite is for s•••@example.com. Sign in, or create a free account, to accept it.",
    );
    expect(
      screen.getByRole("link", { name: "Create a free account" }),
    ).toHaveAttribute("href", "/auth/signup?return_to=%2Finvite%2Flrmi_abc");
  });

  it("emails a code to the invited address and joins with it, for an account with another address", async () => {
    user = MIRA;
    preview = invitePreview(false);
    render(<InvitePage token="lrmi_abc" />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Email a code to the invited address",
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "We sent a code to s•••@example.com. It works for 15 minutes.",
    );
    const join = screen.getByRole("button", { name: "Join Saltmere" });
    expect(join).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "042917" },
    });
    fireEvent.click(join);

    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/projects/saltmere"),
    );
    expect(requests).toEqual([
      { path: "/invites/lrmi_abc/code", body: undefined },
      { path: "/invites/lrmi_abc/accept", body: '{"code":"042917"}' },
    ]);
  });

  it("shows why a code was refused and lets the person send a new one", async () => {
    user = MIRA;
    preview = invitePreview(false, { codeSent: true });
    refusal = "That code no longer works. Send a new one.";
    render(<InvitePage token="lrmi_abc" />);

    fireEvent.change(await screen.findByLabelText("Code"), {
      target: { value: "111111" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Join Saltmere" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That code no longer works. Send a new one.",
    );
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "We sent a code to",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks another account to sign in with the invited address when the server sends no email", async () => {
    user = MIRA;
    preview = invitePreview(false, { canEmailCode: false });

    render(<InvitePage token="lrmi_abc" />);

    expect(await screen.findByText(/You're signed in as/)).toHaveTextContent(
      "You're signed in as mira@example.com. Sign in with the Loreum account that uses s•••@example.com to accept it.",
    );
    expect(
      screen.queryByRole("button", { name: /Email a code|Join/ }),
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
