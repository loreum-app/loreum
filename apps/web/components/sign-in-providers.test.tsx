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

  it("notes that a cancelled new account was not created, as information and without naming a provider", async () => {
    mockedApi.mockResolvedValue({ providers: ["google", "discord"] });

    render(
      <SignInOptions
        returnTo={null}
        error="signup_cancelled"
        errorProvider={null}
      />,
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "No new account was created. Sign in the way you usually do.",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
