import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { API_URL } from "@/lib/api";
import SignUpPage from "./page";

let search = "";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async (path: string) => {
    if (path === "/auth/providers") return { providers: ["google"] };
    throw new Error(`unexpected ${path}`);
  },
}));

beforeEach(() => {
  search = "";
});

async function googleHref() {
  const link = await screen.findByRole("link", {
    name: "Continue with Google",
  });
  return link.getAttribute("href");
}

describe("SignUpPage", () => {
  it("returns to the new-world page with its template after signing up", async () => {
    search = `return_to=${encodeURIComponent("/projects/new?template=5e-campaign")}`;

    render(<SignUpPage />);

    expect(await googleHref()).toBe(
      `${API_URL}/auth/google?return_to=%2Fprojects%2Fnew%3Ftemplate%3D5e-campaign`,
    );
  });

  it("drops a return path that leads to another site", async () => {
    for (const offSite of [
      "https://evil.example/projects/new",
      "//evil.example/projects/new",
      "/\\evil.example/projects/new",
      "/\t/evil.example/projects/new",
    ]) {
      search = `return_to=${encodeURIComponent(offSite)}`;
      const { unmount } = render(<SignUpPage />);

      expect(await googleHref()).toBe(`${API_URL}/auth/google`);
      unmount();
    }
  });
});
