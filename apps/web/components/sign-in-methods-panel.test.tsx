import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SignInMethod } from "@loreum/types";
import { api } from "@/lib/api";
import { SignInMethodsPanel } from "./sign-in-methods-panel";

let search = "";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

const google: SignInMethod = {
  id: "acc-google",
  provider: "google",
  linkedAt: "2026-11-02T10:00:00.000Z",
};
const discord: SignInMethod = {
  id: "acc-discord",
  provider: "discord",
  linkedAt: "2026-12-01T10:00:00.000Z",
};

function serve(
  methods: SignInMethod[][],
  providers = ["google", "discord", "linkedin"],
) {
  let call = 0;
  mockedApi.mockImplementation(async (path, init) => {
    if (path === "/auth/providers") return { providers };
    if (path === "/auth/sign-in-methods") {
      return methods[Math.min(call++, methods.length - 1)];
    }
    if (init?.method === "DELETE") return { signedOutSessions: 2 };
    throw new Error(`Unexpected request ${path}`);
  });
}

describe("SignInMethodsPanel", () => {
  beforeEach(() => {
    search = "";
    mockedApi.mockReset();
  });

  it("offers to link each configured provider that is not linked yet", async () => {
    serve([[google]]);

    render(<SignInMethodsPanel />);

    await screen.findByRole("button", { name: "Remove Google" });
    const links = screen.getAllByRole("link");
    expect(
      links.map((link) => [
        link.getAttribute("aria-label"),
        link.getAttribute("href"),
      ]),
    ).toEqual([
      ["Link Discord", "http://localhost:3021/v1/auth/discord/link"],
      ["Link LinkedIn", "http://localhost:3021/v1/auth/linkedin/link"],
    ]);
  });

  it("does not let the only sign-in method be removed", async () => {
    serve([[google]]);

    render(<SignInMethodsPanel />);

    expect(
      await screen.findByRole("button", { name: "Remove Google" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "This is your only way to sign in, so it can't be removed. Link another first.",
      ),
    ).toBeInTheDocument();
  });

  it("removes a sign-in method when another remains and says other devices were signed out", async () => {
    serve([[google, discord], [google]]);
    const onRemoved = vi.fn();

    render(<SignInMethodsPanel onRemoved={onRemoved} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove Discord" }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Remove Discord" }),
      ).not.toBeInTheDocument(),
    );
    expect(mockedApi).toHaveBeenCalledWith(
      "/auth/sign-in-methods/acc-discord",
      {
        method: "DELETE",
      },
    );
    expect(
      screen.getByRole("link", { name: "Link Discord" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Google" }),
    ).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Discord is removed, and your other devices are signed out.",
    );
    expect(onRemoved).toHaveBeenCalledTimes(1);
  });

  it("does not let Google be removed when the other linked provider is turned off", async () => {
    serve([[google, discord]], ["google"]);

    render(<SignInMethodsPanel />);

    expect(
      await screen.findByRole("button", { name: "Remove Google" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Remove Discord" }),
    ).toBeEnabled();
    // The linked date's format depends on the locale.
    expect(
      screen.getByText(/^Linked .+ · Discord sign-in is turned off$/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Google sign-in is turned off/)).toBeNull();
    expect(
      screen.getByText(
        "This is your only way to sign in, so it can't be removed. Link another first.",
      ),
    ).toBeInTheDocument();
  });

  it("says removing a method leaves API keys and AI connections working and links to where to revoke them", async () => {
    serve([[google, discord]]);

    render(<SignInMethodsPanel />);

    await screen.findByRole("button", { name: "Remove Google" });
    const note = screen.getByText(/When you remove a method/);
    expect(note).toHaveTextContent(
      "When you remove a method, Loreum stops signing you in with it and signs out your other devices. API keys and AI connections keep working; you can revoke them in each world's settings.",
    );
    expect(
      screen.getByRole("link", { name: "each world's settings" }),
    ).toHaveAttribute("href", "/projects");
  });

  it("explains a link refused because the account belongs to someone else", async () => {
    search = "link_error=identity_taken&provider=linkedin";
    serve([[google]]);

    render(<SignInMethodsPanel />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That LinkedIn account already signs in to another Loreum account.",
    );
  });
});
