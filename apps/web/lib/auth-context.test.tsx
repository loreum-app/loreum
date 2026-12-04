import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthProvider, useAuth } from "./auth-context";

function LogoutButton() {
  const { logout } = useAuth();
  return <button onClick={() => void logout()}>Sign out</button>;
}

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/auth/me")
        ? Response.json({ id: "u1", email: "a@b.c", username: "a", roles: [] })
        : new Response(null, { status: 204 }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signing out", () => {
  it("removes the unsaved drafts this browser kept, and leaves other settings", async () => {
    window.localStorage.setItem(
      "loreum:section-draft:entity-1/secrets",
      JSON.stringify({ values: { secrets: "Vader is his father" } }),
    );
    window.localStorage.setItem(
      "loreum:scene-draft:scene-1",
      JSON.stringify({ text: "Unsaved scene", baseHash: "h", at: "t" }),
    );
    window.localStorage.setItem("loreum-theme", "dark");
    render(
      <AuthProvider>
        <LogoutButton />
      </AuthProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() =>
      expect(Object.keys({ ...window.localStorage })).toEqual(["loreum-theme"]),
    );
  });
});
