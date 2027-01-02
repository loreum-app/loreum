import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UserMenu } from "./user-menu";

let roles: string[] = [];

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: {
      id: "u1",
      email: "mara@example.com",
      username: "mara",
      displayName: "Mara Vell",
      avatarUrl: null,
      roles,
    },
    loading: false,
    logout: vi.fn(),
  }),
}));

function openMenu() {
  render(<UserMenu />);
  fireEvent.click(screen.getByRole("button"));
}

describe("UserMenu", () => {
  beforeEach(() => {
    roles = ["USER"];
  });

  it("names its button for people who can't see the picture", () => {
    render(<UserMenu />);
    expect(screen.getByRole("button")).toHaveAccessibleName("Your account");
  });

  it("links an admin to the admin dashboard", async () => {
    roles = ["USER", "ADMIN"];
    openMenu();
    const admin = await screen.findByRole("menuitem", { name: "Admin" });
    expect(admin.closest("a")).toHaveAttribute("href", "/admin");
  });

  it("shows no admin link to an account without the admin role", async () => {
    openMenu();
    await screen.findByRole("menuitem", { name: "Account" });
    expect(screen.queryByRole("menuitem", { name: "Admin" })).toBeNull();
  });

  it("links to the Discord invite in a new tab", async () => {
    openMenu();
    const discord = await screen.findByRole("menuitem", {
      name: "Join the Discord",
    });
    const link = discord.closest("a");
    expect(link).toHaveAttribute("href", "https://discord.gg/A2s5gZ8rcz");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});
