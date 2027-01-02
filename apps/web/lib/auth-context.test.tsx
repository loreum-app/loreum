import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { SignOutDialog } from "@/components/sign-out-dialog";
import { AuthProvider, useAuth } from "./auth-context";
import { announcePlan } from "./plan-news";
import { COPY_TIMES, keepCopy, leftCopies } from "./co-editing/kept-copies";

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

const usualCopyTimes = { ...COPY_TIMES };

afterEach(() => {
  Object.assign(COPY_TIMES, usualCopyTimes);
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

  it("counts a text that is written together, and deletes only this account's copy of it", async () => {
    const copy = {
      editor: "closed-tab",
      place: {
        projectSlug: "saltmere",
        projectId: "p1",
        model: "Scene",
        id: "scene-1",
        field: "content",
        label: "The lamp",
        href: "/projects/saltmere",
      },
      epoch: "first",
      state: new Uint8Array(),
      at: 1,
    } as const;
    await keepCopy({ ...copy, userId: "u1" });
    await keepCopy({ ...copy, editor: "another", userId: "u2" });
    await renderSignedIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));

    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "You have unsaved changes in 1 place. Signing out discards them.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(logoutRequests()).toHaveLength(1));
    await waitFor(async () => expect(await leftCopies("u1")).toEqual([]));
    expect((await leftCopies("u2")).map(({ editor }) => editor)).toEqual([
      "another",
    ]);
  });

  it("signs out and removes the drafts when the browser's database never answers", async () => {
    COPY_TIMES.answerMs = 20;
    vi.stubGlobal("indexedDB", { open: () => ({}) });
    storeDrafts();
    await renderSignedIn();
    fireEvent.click(screen.getByRole("button", { name: "Sign out of Loreum" }));

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    expect(await screen.findByText("Signed out")).toBeInTheDocument();
    expect(Object.keys({ ...window.localStorage })).toEqual(["loreum-theme"]);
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

describe("finding out who is signed in", () => {
  function SessionState() {
    const { user, loading, failed, refresh } = useAuth();
    return (
      <>
        <p>
          {failed ? "failed, " : ""}
          {loading
            ? "loading"
            : user
              ? `signed in as ${user.email}`
              : "signed out"}
        </p>
        <button onClick={() => void refresh()}>Check again</button>
      </>
    );
  }

  const account = { id: "u1", email: "a@b.c", username: "a", roles: [] };

  /** Answers /auth/me with each reply in turn, then keeps giving the last. */
  function answerWith(...replies: Array<() => Promise<Response>>) {
    const answer = vi.fn(() =>
      (replies.length > 1 ? replies.shift()! : replies[0]!)(),
    );
    vi.stubGlobal("fetch", answer);
    return answer;
  }

  const unreachable = () => Promise.reject(new TypeError("Failed to fetch"));
  const status = (code: number) => async () =>
    Response.json({ message: "No" }, { status: code });

  function renderState() {
    render(
      <AuthProvider>
        <SessionState />
      </AuthProvider>,
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports signed out when the API answers that nobody is signed in", async () => {
    answerWith(status(401));
    renderState();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("signed out")).toBeInTheDocument();
  });

  it.each([
    ["can't be reached", unreachable],
    ["has too many requests", status(429)],
    ["answers with a server error", status(502)],
  ])(
    "does not report signed out while the API %s, and signs in once it answers",
    async (_when, failure) => {
      answerWith(failure, async () => Response.json(account));
      renderState();

      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(screen.getByText("failed, loading")).toBeInTheDocument();

      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(screen.getByText("signed in as a@b.c")).toBeInTheDocument();
    },
  );

  it("asks once a minute through a long outage, and signs in when the API is back", async () => {
    const answer = answerWith(unreachable);
    renderState();
    // Each retry is scheduled by a render, so time passes in steps.
    for (const wait of [0, 1000, 2000, 4000, 8000, 16_000])
      await act(() => vi.advanceTimersByTimeAsync(wait));
    expect(answer).toHaveBeenCalledTimes(6);
    for (let minute = 0; minute < 10; minute++)
      await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(answer).toHaveBeenCalledTimes(16);
    expect(screen.getByText("failed, loading")).toBeInTheDocument();

    answerWith(async () => Response.json(account));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByText("signed in as a@b.c")).toBeInTheDocument();
  });

  it("asks again at once on request", async () => {
    answerWith(unreachable);
    renderState();
    await act(() => vi.advanceTimersByTimeAsync(0));

    answerWith(async () => Response.json(account));
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("signed in as a@b.c")).toBeInTheDocument();
  });

  it("keeps the signed-in account when a later check fails", async () => {
    answerWith(async () => Response.json(account), unreachable);
    renderState();
    await act(() => vi.advanceTimersByTimeAsync(0));

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText("failed, signed in as a@b.c")).toBeInTheDocument();
  });
});

describe("the plan beside the name", () => {
  let plan = "FREE";
  const Plan = () => {
    const { user } = useAuth();
    return <p>{user ? `Plan: ${user.plan}` : "Nobody"}</p>;
  };
  const answer = async () =>
    Response.json({ id: "u1", email: "a@b.c", username: "a", roles: [], plan });

  beforeEach(() => {
    plan = "FREE";
    fetchMock.mockImplementation(answer);
  });

  it("changes at once when another tab says that the plan changed", async () => {
    render(
      <AuthProvider>
        <Plan />
      </AuthProvider>,
    );
    await screen.findByText("Plan: FREE");

    plan = "PRO";
    announcePlan();

    expect(await screen.findByText("Plan: PRO")).toBeInTheDocument();
  });

  it("is read again when the tab gets focus, and stays when that fails", async () => {
    const now = vi.spyOn(Date, "now");
    render(
      <AuthProvider>
        <Plan />
      </AuthProvider>,
    );
    await screen.findByText("Plan: FREE");

    plan = "TEAM";
    const later = Date.now() + 11_000;
    now.mockReturnValue(later);
    fireEvent.focus(window);
    expect(await screen.findByText("Plan: TEAM")).toBeInTheDocument();

    now.mockReturnValue(later + 11_000);
    fetchMock.mockImplementation(
      async () => new Response(null, { status: 401 }),
    );
    const before = fetchMock.mock.calls.length;
    fireEvent.focus(window);
    await waitFor(() =>
      expect(fetchMock.mock.calls.length).toBeGreaterThan(before),
    );
    await act(async () => {});
    expect(screen.getByText("Plan: TEAM")).toBeInTheDocument();
    now.mockRestore();
  });
});
