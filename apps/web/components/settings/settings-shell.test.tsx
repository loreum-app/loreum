import type { ComponentProps } from "react";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorldProvider } from "@/components/quests/test-world";
import { MembershipProvider } from "@/lib/members";
import { SettingsShell } from "./settings-shell";

const address = vi.hoisted(() => ({ pathname: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => address.pathname,
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));

beforeEach(() => {
  address.pathname = "/projects/reach/settings";
});

function show(world: Omit<ComponentProps<typeof WorldProvider>, "children">) {
  render(
    <WorldProvider {...world}>
      <SettingsShell>
        <p>The page</p>
      </SettingsShell>
    </WorldProvider>,
  );
}

const menu = () =>
  within(screen.getByRole("navigation", { name: "Settings" }))
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);

describe("SettingsShell", () => {
  it("lists every settings page for the owner and marks the open one", () => {
    address.pathname = "/projects/reach/settings/export";
    show({});

    expect(menu()).toEqual([
      ["General", "/projects/reach/settings"],
      ["Members", "/projects/reach/members"],
      ["Game setup", "/projects/reach/setup"],
      ["Custom fields", "/projects/reach/fields"],
      ["Connect AI and API keys", "/projects/reach/settings/connect"],
      ["Export", "/projects/reach/settings/export"],
    ]);
    expect(
      screen
        .getAllByRole("link", { current: "page" })
        .map((link) => link.textContent),
    ).toEqual(["Export"]);
    expect(screen.getByText("The page")).toBeInTheDocument();
  });

  it("names the setup of a video game after its readers", () => {
    show({ kind: "VIDEO_GAME" });

    expect(
      screen.getByRole("link", { name: "Reader setup" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Game setup" })).toBeNull();
  });

  it("leaves the export out for an author without admin rights", () => {
    show({ role: "AUTHOR" });

    expect(menu().map(([label]) => label)).toEqual([
      "General",
      "Members",
      "Game setup",
      "Custom fields",
      "Connect AI and API keys",
    ]);
  });

  it("leaves members and their setup out while a world can't have members", () => {
    render(
      <WorldProvider>
        <MembershipProvider value={null}>
          <SettingsShell>
            <p>The page</p>
          </SettingsShell>
        </MembershipProvider>
      </WorldProvider>,
    );

    expect(menu().map(([label]) => label)).toEqual([
      "General",
      "Custom fields",
      "Connect AI and API keys",
      "Export",
    ]);
  });

  it("shows a player the page alone", () => {
    address.pathname = "/projects/reach/members";
    show({ role: "PLAYER" });

    expect(screen.getByText("The page")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Settings" })).toBeNull();
  });
});
