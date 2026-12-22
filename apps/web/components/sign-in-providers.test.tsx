import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { SignInOptions } from "./sign-in-providers";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

describe("SignInOptions", () => {
  beforeEach(() => {
    mockedApi.mockReset();
  });

  it("shows a button for each provider the server has configured and none for the others", async () => {
    mockedApi.mockResolvedValue({ providers: ["google", "linkedin"] });

    render(
      <SignInOptions
        returnTo="/authorize?x=1"
        error={null}
        errorProvider={null}
        existingProviders={null}
      />,
    );

    const google = await screen.findByRole("link", {
      name: "Continue with Google",
    });
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "http://localhost:3021/v1/auth/google?return_to=%2Fauthorize%3Fx%3D1",
      "http://localhost:3021/v1/auth/linkedin?return_to=%2Fauthorize%3Fx%3D1",
    ]);
    expect(google).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Continue with Discord" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      existing: "discord",
      message:
        "This email already has a Loreum account. Sign in with Discord, which you used to create it.",
    },
    {
      existing: "discord,linkedin",
      message:
        "This email already has a Loreum account. Sign in with Discord or LinkedIn, which you used to create it.",
    },
    {
      existing: null,
      message:
        "This email already has a Loreum account. Sign in the way you created it.",
    },
    {
      existing: "google",
      message:
        "This email already has a Loreum account, created with a different Google account. Sign in with that Google account.",
    },
    {
      existing: "myspace",
      message:
        "This email already has a Loreum account. Sign in the way you created it.",
    },
  ])(
    "tells a user whose email already has an account to sign in the way they created it (existing: $existing)",
    async ({ existing, message }) => {
      mockedApi.mockResolvedValue({ providers: ["google", "discord"] });

      render(
        <SignInOptions
          returnTo={null}
          error="account_exists"
          errorProvider="google"
          existingProviders={existing}
        />,
      );

      expect((await screen.findByRole("alert")).textContent).toBe(message);
    },
  );
});
