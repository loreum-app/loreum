"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

/*
 * Asks before unsaved edits are lost. Editors call useUnsavedChangesGuard
 * while they hold changes; one set of listeners serves every such editor on
 * the page, so leaving asks once however many editors have changes.
 *
 * - Closing the tab, reloading, or typing a new address shows the browser's
 *   own prompt (beforeunload). Browsers allow nothing else there.
 * - In-app links and the back and forward buttons show the app's "Discard
 *   changes?" dialog (UnsavedChangesDialog, mounted once in the root layout).
 *   The App Router has no navigation event to cancel, so links are caught by
 *   a click listener in the capture phase, before the Link's own handler,
 *   and history moves by a popstate listener in the capture phase, before
 *   the router's. A history move has already happened when popstate fires,
 *   so the guard moves back to the page and moves on again after Discard.
 * - Navigation started in code (router.push and router.replace) cannot be
 *   caught, so code that navigates on the user's behalf goes through
 *   confirmNavigation. A navigation right after a save needs no question, and
 *   would get a wrong one: the saved editor's guard is still registered until
 *   React re-renders.
 * - Closing an editor, or replacing what it shows, asks through the function
 *   useUnsavedChangesGuard returns. A dialog that holds its form's state
 *   uses useDialogCloseGuard; one whose form is a child component uses
 *   useDialogUnsavedChanges.
 */

/** Editors with unsaved changes, each with what discarding its changes does. */
const guards = new Map<symbol, () => void>();

/**
 * The history entry the guarded page is on, from the Navigation API where
 * the browser has it, so a history move of any length can be reversed.
 */
let guardedIndex: number | null = null;
/** The next popstate is the guard moving back to the page; it is swallowed. */
let restoring = false;
/** The next popstate or link click is a navigation the user allowed. */
let allowed = false;

export function hasUnsavedChanges(): boolean {
  return guards.size > 0;
}

// ── The open question ──

let question: { answer: (discard: boolean) => void } | null = null;
const questionListeners = new Set<() => void>();
let dialogsMounted = 0;

function emitQuestion() {
  for (const listener of questionListeners) listener();
}

/**
 * Asks "Discard changes?" in the app's dialog and resolves to true when the
 * user chooses Discard. A second question while one is open replaces it,
 * and the first resolves to false.
 */
export function confirmDiscard(): Promise<boolean> {
  if (dialogsMounted === 0) {
    return Promise.reject(
      new Error("UnsavedChangesDialog must be mounted to ask about changes."),
    );
  }
  question?.answer(false);
  return new Promise((resolve) => {
    const asked = {
      answer: (discard: boolean) => {
        if (question === asked) question = null;
        emitQuestion();
        resolve(discard);
      },
    };
    question = asked;
    emitQuestion();
  });
}

/** For UnsavedChangesDialog: whether a question is open, and how to answer it. */
export function useDiscardQuestion(): {
  open: boolean;
  answer: (discard: boolean) => void;
} {
  useEffect(() => {
    dialogsMounted += 1;
    return () => {
      dialogsMounted -= 1;
    };
  }, []);
  const open = useSyncExternalStore(
    (listener) => {
      questionListeners.add(listener);
      return () => questionListeners.delete(listener);
    },
    () => question !== null,
    () => false,
  );
  return { open, answer: (discard) => question?.answer(discard) };
}

/** Runs every editor's discard, before a navigation the user allowed. */
function discardAll() {
  for (const discard of [...guards.values()]) discard();
}

/**
 * For navigation started in code, such as router.push from a button or after
 * creating a record: runs `navigate` at once when nothing is unsaved.
 * Otherwise it asks, and on Discard runs every editor's discard and then
 * `navigate`; on Stay nothing happens.
 */
export function confirmNavigation(navigate: () => void): void {
  if (guards.size === 0) {
    navigate();
    return;
  }
  void confirmDiscard().then((discard) => {
    if (!discard) return;
    discardAll();
    navigate();
  });
}

// ── Listeners ──

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  // Older browsers show the prompt only when returnValue is set.
  event.returnValue = "";
}

/** The anchor an in-app, same-tab click on a different page would follow. */
function navigatingAnchor(event: MouseEvent): HTMLAnchorElement | null {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return null;
  }
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const anchor = target.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  // In-page anchors such as a contents list do not leave the page.
  if (
    url.pathname === window.location.pathname &&
    url.search === window.location.search
  ) {
    return null;
  }
  return anchor;
}

function guardLinkClick(event: MouseEvent) {
  if (allowed) {
    allowed = false;
    return;
  }
  const anchor = navigatingAnchor(event);
  if (!anchor) return;
  event.preventDefault();
  event.stopPropagation();
  void confirmDiscard().then((discard) => {
    if (!discard) return;
    discardAll();
    // Clicking again lets the Link route as it would have.
    allowed = true;
    anchor.click();
    allowed = false;
  });
}

function currentIndex(): number | null {
  const navigation = (
    window as { navigation?: { currentEntry?: { index: number } | null } }
  ).navigation;
  return navigation?.currentEntry?.index ?? null;
}

function guardHistoryMove(event: PopStateEvent) {
  if (restoring) {
    restoring = false;
    event.stopImmediatePropagation();
    return;
  }
  if (allowed) {
    allowed = false;
    return;
  }
  if (guards.size === 0) return;
  event.stopImmediatePropagation();
  // How far the user moved. Without the Navigation API the move is taken to
  // be one step back, which is what the back button does.
  const now = currentIndex();
  const delta = guardedIndex !== null && now !== null ? guardedIndex - now : 1;
  if (delta === 0) return;
  restoring = true;
  window.history.go(delta);
  void confirmDiscard().then((discard) => {
    if (!discard) return;
    discardAll();
    allowed = true;
    window.history.go(-delta);
  });
}

function startListening() {
  guardedIndex = currentIndex();
  restoring = false;
  allowed = false;
  window.addEventListener("beforeunload", warnBeforeUnload);
  document.addEventListener("click", guardLinkClick, true);
}

function stopListening() {
  window.removeEventListener("beforeunload", warnBeforeUnload);
  document.removeEventListener("click", guardLinkClick, true);
}

// The history listener is added when this module loads, before the router
// adds its own. Listeners on window run in the order they were added, and the
// router renders the next page synchronously inside its popstate listener,
// which would unmount the editors, and with them a listener added later,
// before it ran.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", guardHistoryMove, true);
}

/**
 * Asks before leaving the page while `dirty` is true. `onDiscard` runs when
 * the user chooses Discard in the app's dialog, just before the page changes;
 * use it to clear anything kept for later, such as a stored draft.
 *
 * Returns `leave`, for closing the editor or replacing what it shows: it runs
 * its callback at once while `dirty` is false, and otherwise asks first and,
 * on Discard, runs `onDiscard` and then the callback.
 */
export function useUnsavedChangesGuard(
  dirty: boolean,
  onDiscard?: () => void,
): (proceed: () => void) => void {
  const latest = useRef({ dirty, onDiscard });
  useEffect(() => {
    latest.current = { dirty, onDiscard };
  });

  useEffect(() => {
    if (!dirty) return;
    const token = Symbol("unsaved changes");
    if (guards.size === 0) startListening();
    guards.set(token, () => latest.current.onDiscard?.());
    return () => {
      guards.delete(token);
      if (guards.size === 0) stopListening();
    };
  }, [dirty]);

  return useCallback((proceed: () => void) => {
    if (!latest.current.dirty) {
      proceed();
      return;
    }
    void confirmDiscard().then((discard) => {
      if (!discard) return;
      latest.current.onDiscard?.();
      proceed();
    });
  }, []);
}

/**
 * For a dialog that holds its form's state. Returns the Dialog's
 * onOpenChange: while the dialog is open and `dirty`, Escape, the close
 * button, or a click outside asks before closing, and on Discard runs
 * `onDiscard` and closes. Leaving the page with the dialog open and dirty
 * asks too, and Discard runs `onDiscard`. Submitting and the form's own
 * Cancel call the caller's onOpenChange directly, so they close without
 * asking.
 */
export function useDialogCloseGuard(
  open: boolean,
  dirty: boolean,
  onOpenChange: (open: boolean) => void,
  onDiscard?: () => void,
): (open: boolean) => void {
  const leave = useUnsavedChangesGuard(open && dirty, onDiscard);
  return (next) => {
    if (next) onOpenChange(true);
    else leave(() => onOpenChange(false));
  };
}

/**
 * For a dialog whose form is a child component, mounted only while the dialog
 * is open. The form reports whether it has unsaved changes with
 * `onDirtyChange` (and false when it unmounts); the returned `onOpenChange`
 * goes to the Dialog, and asks before Escape, the close button, or a click
 * outside closes it while there are changes. The form's own Cancel and its
 * close after saving call the caller's onOpenChange directly. `onDiscard`
 * runs on Discard, before the dialog closes; use it to clear a stored draft.
 */
export function useDialogUnsavedChanges(
  open: boolean,
  onOpenChange: (open: boolean) => void,
  onDiscard?: () => void,
): {
  onDirtyChange: (dirty: boolean) => void;
  onOpenChange: (open: boolean) => void;
} {
  const [dirty, setDirty] = useState(false);
  return {
    onDirtyChange: setDirty,
    onOpenChange: useDialogCloseGuard(open, dirty, onOpenChange, onDiscard),
  };
}
