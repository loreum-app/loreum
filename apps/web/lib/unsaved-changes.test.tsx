import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import {
  confirmDiscard,
  confirmNavigation,
  useUnsavedChangesGuard,
} from "./unsaved-changes";

// A plain anchor, the element next/link renders: Link needs a mounted app
// router. The rule against plain page links checks only literal hrefs.
const TIMELINE_HREF = "/projects/reach/timeline";

function Editor({
  dirty,
  onDiscard,
}: {
  dirty: boolean;
  onDiscard?: () => void;
}) {
  useUnsavedChangesGuard(dirty, onDiscard);
  return null;
}

/** An editor, a link to another page, and the app's dialog. */
function renderPage(dirty: boolean) {
  const onDiscard = vi.fn();
  const followed = vi.fn((e: React.MouseEvent) => e.preventDefault());
  const view = render(
    <>
      <Editor dirty={dirty} onDiscard={onDiscard} />
      <a href={TIMELINE_HREF} onClick={followed}>
        Timeline
      </a>
      <UnsavedChangesDialog />
    </>,
  );
  return { onDiscard, followed, view };
}

function unload(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function answer(choice: "Stay" | "Discard") {
  const dialog = await screen.findByRole("dialog", {
    name: "Discard changes?",
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: choice }));
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useUnsavedChangesGuard", () => {
  it("lets the page unload and links follow when nothing is unsaved", () => {
    const { followed } = renderPage(false);

    expect(unload()).toBe(false);
    fireEvent.click(screen.getByRole("link", { name: "Timeline" }));

    expect(followed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("asks the browser to confirm unloading while changes are unsaved", () => {
    renderPage(true);

    expect(unload()).toBe(true);
  });

  it("stops asking once the changes are saved or discarded", () => {
    const { view } = renderPage(true);

    view.rerender(
      <>
        <Editor dirty={false} />
        <UnsavedChangesDialog />
      </>,
    );

    expect(unload()).toBe(false);
  });

  it("keeps the user on the page and the changes when they choose Stay", async () => {
    const { followed, onDiscard } = renderPage(true);

    fireEvent.click(screen.getByRole("link", { name: "Timeline" }));
    await answer("Stay");

    expect(followed).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("discards the changes and follows the link when they choose Discard", async () => {
    const { followed, onDiscard } = renderPage(true);

    fireEvent.click(screen.getByRole("link", { name: "Timeline" }));
    await answer("Discard");

    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(followed).toHaveBeenCalledTimes(1);
  });

  it("does not ask for a link within the same page", () => {
    renderPage(true);
    const followed = vi.fn((e: React.MouseEvent) => e.preventDefault());
    render(
      <a href="#details" onClick={followed}>
        Details
      </a>,
    );

    fireEvent.click(screen.getByRole("link", { name: "Details" }));

    expect(followed).toHaveBeenCalledTimes(1);
  });

  it("moves back to the page on the back button, and goes back after Discard", async () => {
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {});
    const router = vi.fn();
    window.addEventListener("popstate", router);
    try {
      const { onDiscard } = renderPage(true);

      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(router).not.toHaveBeenCalled();
      expect(go.mock.calls).toEqual([[1]]);

      // The guard's own move back to the page reaches nobody.
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(router).not.toHaveBeenCalled();

      await answer("Discard");
      expect(onDiscard).toHaveBeenCalledTimes(1);
      expect(go.mock.calls).toEqual([[1], [-1]]);

      // The move the user allowed reaches the router.
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(router).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("popstate", router);
    }
  });
});

describe("confirmDiscard", () => {
  it("resolves to the user's answer", async () => {
    render(<UnsavedChangesDialog />);

    let stay: Promise<boolean> = Promise.resolve(true);
    act(() => {
      stay = confirmDiscard();
    });
    await answer("Stay");
    await expect(stay).resolves.toBe(false);

    let discard: Promise<boolean> = Promise.resolve(false);
    act(() => {
      discard = confirmDiscard();
    });
    await answer("Discard");
    await expect(discard).resolves.toBe(true);
  });

  it("fails when the app's dialog is not mounted", async () => {
    await expect(confirmDiscard()).rejects.toThrow(
      "UnsavedChangesDialog must be mounted",
    );
  });
});

/** An editor whose Close button closes it through the guard's `leave`. */
function ClosableEditor({
  name,
  dirty,
  log,
}: {
  name: string;
  dirty: boolean;
  log: string[];
}) {
  const leave = useUnsavedChangesGuard(dirty, () =>
    log.push(`discard ${name}`),
  );
  return (
    <button
      type="button"
      onClick={() => leave(() => log.push(`close ${name}`))}
    >
      Close {name}
    </button>
  );
}

describe("closing an editor through the guard", () => {
  it("closes at once when the editor has nothing unsaved", () => {
    const log: string[] = [];
    render(
      <>
        <ClosableEditor name="era" dirty={false} log={log} />
        <UnsavedChangesDialog />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close era" }));

    expect(log).toEqual(["close era"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the editor open and its changes when the user chooses Stay", async () => {
    const log: string[] = [];
    render(
      <>
        <ClosableEditor name="era" dirty log={log} />
        <UnsavedChangesDialog />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close era" }));
    await answer("Stay");

    expect(log).toEqual([]);
  });

  it("discards the changes and then closes when the user chooses Discard", async () => {
    const log: string[] = [];
    render(
      <>
        <ClosableEditor name="era" dirty log={log} />
        <UnsavedChangesDialog />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close era" }));
    await answer("Discard");

    expect(log).toEqual(["discard era", "close era"]);
  });

  it("does not ask about another editor's changes", () => {
    const log: string[] = [];
    render(
      <>
        <ClosableEditor name="era" dirty={false} log={log} />
        <ClosableEditor name="event" dirty log={log} />
        <UnsavedChangesDialog />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close era" }));

    expect(log).toEqual(["close era"]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("confirmNavigation", () => {
  it("navigates at once when nothing is unsaved", () => {
    renderPage(false);
    const navigate = vi.fn();

    confirmNavigation(navigate);

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("stays on the page with the changes when the user chooses Stay", async () => {
    const { onDiscard } = renderPage(true);
    const navigate = vi.fn();

    act(() => confirmNavigation(navigate));
    await answer("Stay");

    expect(navigate).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it("discards every editor's changes before navigating when the user chooses Discard", async () => {
    const log: string[] = [];
    render(
      <>
        <ClosableEditor name="era" dirty log={log} />
        <ClosableEditor name="event" dirty log={log} />
        <UnsavedChangesDialog />
      </>,
    );

    act(() => confirmNavigation(() => log.push("navigate")));
    await answer("Discard");

    expect(log).toEqual(["discard era", "discard event", "navigate"]);
  });
});
