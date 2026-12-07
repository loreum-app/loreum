import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SignOutDialog } from "@/components/sign-out-dialog";
import { AuthProvider, useAuth } from "./auth-context";

function SignedInAs() {
  const { user, loading, logout } = useAuth();
  if (loading) return null;
  return (
    <>
      <p>{user ? `Signed in as ${user.email}` : "Signed out"}</p>
      <button onClick={() => void logout()}>Sign out of Loreum</button>
    </>
  );
}

const fetchMock = vi.fn(async (url: string) =>
  url.endsWith("/auth/me")
    ? Response.json({ id: "u1", email: "a@b.c", username: "a", roles: [] })
    : new Response(null, { status: 204 }),
);

function logoutRequests(): string[] {
  return fetchMock.mock.calls
    .map(([url]) => url)
    .filter((url) => url.endsWith("/auth/logout"));
}

function storeDrafts() {
  window.localStorage.setItem(
    "loreum:section-draft:entity-1/secrets",
    JSON.stringify({ values: { secrets: "Vader is his father" } }),
  );
  window.localStorage.setItem(
    "loreum:scene-draft:scene-1",
    JSON.stringify({ text: "Unsaved scene", baseHash: "h", at: "t" }),
  );
  window.localStorage.setItem("loreum-theme", "dark");
}

async function renderSignedIn() {
  render(
    <AuthProvider>
      <SignedInAs />
      <SignOutDialog />
    </AuthProvider>,
  );
  await screen.findByText("Signed in as a@b.c");
}

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signing out", () => {
  it("asks first when drafts hold unsaved changes", async () => {
    storeDrafts();
    await renderSignedIn();

    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "You have unsaved changes in 2 places. Signing out discards them.",
    );
    expect(logoutRequests()).toEqual([]);
  });

  it("keeps the drafts and the session when the question is cancelled", async () => {
    storeDrafts();
    await renderSignedIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Signed in as a@b.c")).toBeInTheDocument();
    expect(logoutRequests()).toEqual([]);
    expect(Object.keys({ ...window.localStorage }).sort()).toEqual([
      "loreum-theme",
      "loreum:scene-draft:scene-1",
      "loreum:section-draft:entity-1/secrets",
    ]);
  });

  /** The session and every draft are as they were before signing out. */
  function expectStillSignedInWithDrafts() {
    expect(screen.getByText("Signed in as a@b.c")).toBeInTheDocument();
    expect(logoutRequests()).toEqual([]);
    expect(Object.keys({ ...window.localStorage }).sort()).toEqual([
      "loreum-theme",
      "loreum:scene-draft:scene-1",
      "loreum:section-draft:entity-1/secrets",
    ]);
  }

  it("keeps the drafts and the session when Escape closes the question", async () => {
    storeDrafts();
    await renderSignedIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));

    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectStillSignedInWithDrafts();
  });

  it("keeps the drafts and the session when a click outside closes the question", async () => {
    storeDrafts();
    await renderSignedIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));
    await screen.findByRole("dialog");

    // The modal's backdrop covers the page, so a click outside lands on it.
    const outside = document.querySelector<HTMLElement>(
      '[data-slot="dialog-overlay"]',
    )!;
    fireEvent.pointerDown(outside);
    fireEvent.mouseDown(outside);
    fireEvent.pointerUp(outside);
    fireEvent.mouseUp(outside);
    fireEvent.click(outside);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expectStillSignedInWithDrafts();
  });

  it("removes the drafts and signs out once confirmed, and leaves other settings", async () => {
    storeDrafts();
    await renderSignedIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await screen.findByText("Signed out")).toBeInTheDocument();
    expect(logoutRequests()).toHaveLength(1);
    expect(Object.keys({ ...window.localStorage })).toEqual(["loreum-theme"]);
  });

  it("forgets the worlds this browser visited, expiring each workspace's theme cookie at its own path", async () => {
    window.localStorage.setItem("loreum-theme", "dark");
    window.localStorage.setItem(
      "loreum-project-themes",
      JSON.stringify({ ashen: "console", "black sea": "fantasy" }),
    );
    const cookieWrites: string[] = [];
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => "",
      set: (value: string) => cookieWrites.push(value),
    });
    try {
      await renderSignedIn();
      fireEvent.click(
        screen.getByRole("button", { name: "Sign out of Loreum" }),
      );
      expect(await screen.findByText("Signed out")).toBeInTheDocument();
    } finally {
      delete (document as { cookie?: string }).cookie;
    }

    expect(cookieWrites).toEqual([
      "loreum-project-theme=; Path=/projects/ashen; Max-Age=0; SameSite=Lax",
      "loreum-project-theme=; Path=/projects/black%20sea; Max-Age=0; SameSite=Lax",
    ]);
    expect(Object.keys({ ...window.localStorage })).toEqual(["loreum-theme"]);
  });

  it("forgets the cached galaxy layouts, which name the worlds this browser visited", async () => {
    window.localStorage.setItem("loreum-theme", "dark");
    window.localStorage.setItem(
      "loreum:galaxy-layout:v1:ws:secret-world",
      JSON.stringify({ signature: "s", positions: [], at: 1 }),
    );
    window.localStorage.setItem(
      "loreum:galaxy-layout:v1:wiki:star-wars",
      JSON.stringify({ signature: "s", positions: [], at: 2 }),
    );
    await renderSignedIn();

    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));

    expect(await screen.findByText("Signed out")).toBeInTheDocument();
    expect(Object.keys({ ...window.localStorage })).toEqual(["loreum-theme"]);
  });

  it("signs out at once without asking when there are no drafts", async () => {
    window.localStorage.setItem("loreum-theme", "dark");
    await renderSignedIn();

    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));

    expect(await screen.findByText("Signed out")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(logoutRequests()).toHaveLength(1);
    expect(Object.keys({ ...window.localStorage })).toEqual(["loreum-theme"]);
  });
});
