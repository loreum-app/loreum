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

  it("explains a sign-in refused for an unverified email", async () => {
    mockedApi.mockResolvedValue({ providers: ["google", "discord"] });

    render(
      <SignInOptions
        returnTo={null}
        error="email_unverified"
        errorProvider="discord"
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Discord hasn't verified your email address. Verify it in Discord and try again, or continue another way. If you already have a Loreum account, sign in the way you did before and link Discord from your account page.",
    );
  });

  it("explains a sign-in refused because another account uses the email", async () => {
    mockedApi.mockResolvedValue({ providers: ["google", "discord"] });

    render(
      <SignInOptions
        returnTo={null}
        error="email_in_use"
        errorProvider="discord"
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A Loreum account already uses this email address. Sign in the way you usually do, then link Discord from your account page.",
    );
  });
});
