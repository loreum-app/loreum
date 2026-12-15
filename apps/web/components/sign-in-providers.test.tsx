import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { providerList, SignInOptions } from "./sign-in-providers";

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

  it("tells a user who cancelled a new account how to reach the one they have", async () => {
    mockedApi.mockResolvedValue({ providers: ["google", "discord"] });

    render(
      <SignInOptions
        returnTo={null}
        error="signup_cancelled"
        errorProvider="discord"
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No new account was created. Continue with Discord to use the account you already have.",
    );
  });
});

describe("providerList", () => {
  it("names one, two, or more providers in prose", () => {
    expect(providerList(["discord"])).toBe("Discord");
    expect(providerList(["discord", "linkedin"])).toBe("Discord or LinkedIn");
    expect(providerList(["google", "discord", "linkedin"])).toBe(
      "Google, Discord, or LinkedIn",
    );
  });
});
