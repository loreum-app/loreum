import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, onWorldWrite } from "@/lib/api";
import { PageReloader, RELOAD_TIMES, type ReloadedPage } from "./page-reloader";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  onWorldWrite: vi.fn(),
}));

/** Says that this tab saved something. */
let writeHere: () => void = () => {};
let answers: ((answer: string | Error) => void)[] = [];
let shown: string[] = [];
let gone: boolean[] = [];

let page: ReloadedPage<string>;

function openPage() {
  page = {
    id: "work-1",
    shown: "old",
    load: () =>
      new Promise((resolve, reject) =>
        answers.push((answer) =>
          answer instanceof Error ? reject(answer) : resolve(answer),
        ),
      ),
    show: (next) => shown.push(next),
    showsTexts: true,
    hold: false,
  };
  const reloader = new PageReloader<string>(
    () => page,
    (isGone) => gone.push(isGone),
  );
  reloader.start();
  return reloader;
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  answers = [];
  shown = [];
  gone = [];
  vi.mocked(onWorldWrite).mockImplementation((listener) => {
    writeHere = () => listener("reach", "/projects/reach/lore/tides");
    return () => {
      writeHere = () => {};
    };
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PageReloader", () => {
  it("shows what changed, and nothing when the page is up to date", async () => {
    const reloader = openPage();

    void reloader.changed();
    answers[0]!("old");
    await settle();
    void reloader.changed();
    answers[1]!("new");
    await settle();

    expect(shown).toEqual(["new"]);
  });

  it("reads a changed text only when the page shows that record", async () => {
    const reloader = openPage();
    page = { ...page, shown: { id: "work-1", scene: "scene-1" } as never };

    void reloader.textsChanged(["lore-1"]);
    expect(answers).toHaveLength(0);
    void reloader.textsChanged(["lore-1", "scene-1"]);
    expect(answers).toHaveLength(1);
  });

  it("reads no changed text on a page that shows none", () => {
    const reloader = openPage();
    page = { ...page, shown: "work-1", showsTexts: false };

    void reloader.textsChanged(["work-1"]);

    expect(answers).toHaveLength(0);
  });

  it("reads again for any text that changes while the page is being read", async () => {
    const reloader = openPage();

    void reloader.changed();
    void reloader.textsChanged(["lore-1"]);
    answers[0]!("with lore-1 as it was");
    await settle();

    expect(answers).toHaveLength(2);
  });

  it("reads once more after changes that arrive during a read", async () => {
    const reloader = openPage();

    void reloader.changed();
    void reloader.changed();
    void reloader.changed();
    answers[0]!("first");
    await settle();
    answers[1]!("second");
    await settle();

    expect(shown).toEqual(["first", "second"]);
    expect(answers).toHaveLength(2);
  });

  it("doesn't show an answer from before this tab's own save", async () => {
    const reloader = openPage();

    void reloader.changed();
    writeHere();
    answers[0]!("before the save");
    await settle();
    answers[1]!("after the save");
    await settle();

    expect(shown).toEqual(["after the save"]);
  });

  it("waits while the page is held, also when that began during the read", async () => {
    const reloader = openPage();

    void reloader.changed();
    page = { ...page, hold: true };
    answers[0]!("during the drag");
    await settle();
    expect(shown).toEqual([]);

    page = { ...page, hold: false };
    void reloader.resume();
    answers[1]!("after the drag");
    await settle();
    expect(shown).toEqual(["after the drag"]);
  });

  it("reads nothing in a tab in the background until it is looked at", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const reloader = openPage();

    void reloader.changed();
    await settle();
    expect(answers).toEqual([]);

    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    answers[0]!("new");
    await settle();
    expect(shown).toEqual(["new"]);
  });

  it("ignores what it read of a record that the page has left", async () => {
    const reloader = openPage();

    void reloader.changed();
    page = { ...page, id: "work-2" };
    answers[0]!("the first work");
    await settle();

    expect(shown).toEqual([]);
  });

  it("says when the record is gone, and when it is back", async () => {
    const reloader = openPage();

    void reloader.changed();
    answers[0]!(new ApiError(404, null, "Not found"));
    await settle();
    expect(gone).toEqual([true]);

    void reloader.changed();
    answers[1]!("restored");
    await settle();
    expect(gone).toEqual([true, false]);
    expect(shown).toEqual(["restored"]);
  });

  it("tries a failed read again a few times, then waits for the next change", async () => {
    const reloader = openPage();

    void reloader.changed();
    for (let tries = 0; tries <= RELOAD_TIMES.retries; tries += 1) {
      answers[tries]!(new TypeError("Failed to fetch"));
      await vi.advanceTimersByTimeAsync(RELOAD_TIMES.retryMs);
    }
    expect(answers).toHaveLength(RELOAD_TIMES.retries + 1);
    expect(shown).toEqual([]);

    void reloader.changed();
    answers.at(-1)!("new");
    await settle();
    expect(shown).toEqual(["new"]);
  });
});
