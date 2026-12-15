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
});
