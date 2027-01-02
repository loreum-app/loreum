import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AuthorizePage from "./page";

let client: Record<string, unknown>;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/authorize",
  useSearchParams: () => new URLSearchParams("client_id=abc"),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "dana", email: "dana@example.com" },
    loading: false,
  }),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: async () => ({
    client,
    requestedScopes: ["read"],
    project: { slug: "saltmere", name: "Saltmere" },
    projectUnavailable: false,
    projects: [{ slug: "saltmere", name: "Saltmere", ownerName: null }],
  }),
}));

beforeEach(() => {
  client = {
    clientId: "abc",
    name: "Claude",
    uri: null,
    logoUri: null,
    redirectHost: "claude.ai",
    redirectOrigin: "https://claude.ai",
    isLoopbackRedirect: false,
    verified: true,
  };
});

const NOT_CHECKED =
  "Loreum hasn't checked this app, and any app can use this name. Allow it only if you know where it came from.";

describe("the page that connects an app", () => {
  it("names the address a checked app goes back to, without a warning", async () => {
    render(<AuthorizePage />);

    expect(await screen.findByText("https://claude.ai")).toBeVisible();
    expect(screen.queryByText(NOT_CHECKED)).toBeNull();
  });

  it("warns about an app Loreum hasn't checked", async () => {
    client = {
      ...client,
      redirectHost: "claude.ai.example",
      redirectOrigin: "https://claude.ai.example",
      verified: false,
    };
    render(<AuthorizePage />);

    expect(await screen.findByText(NOT_CHECKED)).toBeVisible();
    expect(screen.getByText("https://claude.ai.example")).toBeVisible();
  });
});
