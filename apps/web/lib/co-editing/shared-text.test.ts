import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyUpdate,
  Doc,
  encodeStateAsUpdate,
  type XmlElement,
  type XmlText,
} from "yjs";
import { COLLAB_FRAGMENT } from "@loreum/types";
import { api } from "@/lib/api";
import {
  addSection,
  apiError,
  CoEditingServer,
  PageSocket,
  textOf,
  TIDES,
  typeParagraph,
} from "@/lib/testing/co-editing-server";
import {
  COPY_TIMES,
  countUnsavedTexts,
  forgetCopies,
  hasEditorFor,
  keepCopy,
  leftCopies,
} from "./kept-copies";
import { openSharedText, TIMES, type SharedText } from "./shared-text";
import { SOCKET_TIMES } from "./socket";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

let server: CoEditingServer;
const views: (() => void)[] = [];
const usualTimes = { ...TIMES };
const usualSocketTimes = { ...SOCKET_TIMES };
const usualCopyTimes = { ...COPY_TIMES };

beforeEach(() => {
  server = new CoEditingServer("The tide turns.");
  PageSocket.server = server;
  vi.stubGlobal("WebSocket", PageSocket);
  vi.mocked(api).mockImplementation(server.api as never);
  Object.assign(SOCKET_TIMES, {
    firstRetryMs: 5,
    longestRetryMs: 20,
    limitedMs: 20,
  });
});

afterEach(async () => {
  await forgetCopies("dana");
  await forgetCopies("ravi");
  views.splice(0).forEach((leave) => leave());
  await new Promise((resolve) => setTimeout(resolve));
  Object.assign(TIMES, usualTimes);
  Object.assign(SOCKET_TIMES, usualSocketTimes);
  Object.assign(COPY_TIMES, usualCopyTimes);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Opens the text in an editor, and waits until it can be written. */
async function open(userId = "dana") {
  const text = openSharedText(TIDES, userId);
  views.push(text.view());
  await until(text, ({ connection }) => connection === "open");
  return text;
}

function until(
  text: SharedText,
  isSo: (state: ReturnType<SharedText["getState"]>) => boolean,
) {
  return vi.waitFor(() => expect(isSo(text.getState())).toBe(true));
}

const isSaved = (text: SharedText) =>
  until(text, ({ status }) => status.kind === "saved");

const type = (text: SharedText, words: string) =>
  typeParagraph(text.getState().open!.document, words);

const typeFirst = (text: SharedText, words: string) => {
  const fragment = text
    .getState()
    .open!.document.getXmlFragment(COLLAB_FRAGMENT);
  const [first] = (fragment.get(0) as XmlElement).toArray();
  (first as XmlText).insert(0, words);
};

const shown = (text: SharedText) => textOf(text.getState().open!.document);

const setAside = (text: SharedText) =>
  text
    .getState()
    .setAside.map(({ words, reason, kept }) => ({ words, reason, kept }));

const copiedWords = async (userId = "dana") =>
  (await leftCopies(userId)).map(({ state }) => textOf(state));

describe("saving", () => {
  it("says a text is saved only once the server has stored the last change", async () => {
    const text = await open();
    await isSaved(text);
    server.savesFail = true;

    type(text, "Gulls cry.");
    expect(text.getState().status).toEqual({ kind: "saving" });
    await vi.waitFor(() =>
      expect(server.text).toBe("The tide turns.\n\nGulls cry."),
    );
    expect(text.getState().status).toEqual({ kind: "saving" });
    server.save();

    await isSaved(text);
  });

  it("doesn't take a save for one that covers later changes", async () => {
    const text = await open();
    await isSaved(text);

    type(text, "First.");
    await vi.waitFor(() => expect(server.text).toContain("First."));
    server.tell({ type: "saving", save: 90 });
    await vi.waitFor(() => expect(text.getState().status.kind).toBe("saving"));
    await new Promise((resolve) => setTimeout(resolve));
    type(text, "Second.");
    server.tell({ type: "saved", save: 90 });
    await vi.waitFor(() => expect(server.text).toContain("Second."));

    expect(text.getState().status).toEqual({ kind: "saving" });
    server.save();
    await isSaved(text);
  });

  it("says why readers don't see the text, until a save succeeds", async () => {
    const text = await open();
    await isSaved(text);
    server.unsaved = { reason: "too_long", message: "This text is too long." };
    type(text, "Too much.");
    await vi.waitFor(() => expect(server.text).toContain("Too much."));
    server.save();
    await until(text, ({ status }) => status.kind === "unsaved");
    expect(text.getState()).toMatchObject({
      status: {
        kind: "unsaved",
        message: "This text is too long.",
        earlier: false,
      },
      // The server keeps the changes, so nothing is lost with the page.
      hasUnsavedChanges: false,
    });

    server.unsaved = null;
    server.save();

    await isSaved(text);
  });

  it("says that a text already held unsaved changes when it was opened", async () => {
    server.unsaved = { reason: "too_long", message: "This text is too long." };
    server.noticesOnJoining = [{ type: "unsaved", save: 0, ...server.unsaved }];
    server.savesFail = true;
    const earlier = (is: boolean) => ({
      kind: "unsaved",
      message: "This text is too long.",
      earlier: is,
    });

    const text = await open();
    expect(text.getState()).toMatchObject({
      status: earlier(true),
      hasUnsavedChanges: false,
    });
    server.save();
    type(text, "More.");
    await vi.waitFor(() => expect(server.text).toContain("More."));
    server.save();
    await vi.waitFor(() =>
      expect(text.getState()).toMatchObject({
        status: earlier(false),
        hasUnsavedChanges: false,
      }),
    );

    server.unsaved = null;
    server.save();
    await isSaved(text);
  });

  it("offers no words to someone who typed nothing in a text with unsaved changes", async () => {
    server.unsaved = { reason: "too_long", message: "This text is too long." };
    const text = await open();
    await until(text, ({ status }) => status.kind === "unsaved");
    server.ticketError = server.project = apiError(404);
    server.closeAll(4403);

    await until(text, ({ ending }) => ending === "access");
    expect(setAside(text)).toEqual([]);
  });

  it("says so when saving takes too long", async () => {
    TIMES.lateMs = 20;
    const text = await open();
    await isSaved(text);
    server.savesFail = true;

    type(text, "Slow.");

    await until(text, ({ status }) => status.kind === "late");
  });
});

describe("without a connection", () => {
  it("keeps typing and a copy on the device, and sends it on reconnecting", async () => {
    const text = await open();
    await isSaved(text);
    server.goOffline();
    await until(text, ({ connection }) => connection === "unreachable");

    type(text, "Written at sea.");
    await vi.waitFor(async () =>
      expect(await countUnsavedTexts("dana")).toBe(1),
    );
    expect(text.getState()).toMatchObject({
      status: { kind: "saving" },
      kept: true,
    });
    server.offline = false;

    await isSaved(text);
    expect(server.text).toBe("The tide turns.\n\nWritten at sea.");
    await vi.waitFor(async () =>
      expect(await countUnsavedTexts("dana")).toBe(0),
    );
  });

  it("asks for a new ticket for every connection", async () => {
    const text = await open();
    server.closeAll(1012);
    await until(text, ({ connection }) => connection !== "open");
    await until(text, ({ connection }) => connection === "open");

    expect(server.ticketRequests).toBe(2);
  });

  it("says that the browser can't keep a copy", async () => {
    const text = await open();
    await isSaved(text);
    server.goOffline();
    const put = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(() => {
        throw new DOMException("Full", "QuotaExceededError");
      });

    type(text, "Nowhere to go.");

    await until(text, ({ kept }) => !kept);
    put.mockRestore();
  });

  it("saves the last changes after its editor was closed", async () => {
    const text = await open();
    await isSaved(text);
    server.goOffline();
    type(text, "Last words.");
    views.splice(0).forEach((leave) => leave());
    server.offline = false;

    await vi.waitFor(() =>
      expect(textOf(server.stored)).toContain("Last words."),
    );
    await vi.waitFor(async () =>
      expect(await countUnsavedTexts("dana")).toBe(0),
    );
  });
});

describe("secret sections that nobody can read", () => {
  const SECTION = "11111111-1111-4111-8111-111111111111";
  const ELSEWHERE = "22222222-2222-4222-8222-222222222222";
  const notice = {
    type: "sections-separated" as const,
    ids: [SECTION, ELSEWHERE],
  };
  const theSection = (document: Doc) => addSection(document, SECTION);

  it("are named once they are in the text, and not again after an author saw them", async () => {
    server.noticesOnJoining = [notice];
    const text = await open();
    expect(text.getState().unshared).toEqual([]);

    server.typeElsewhere(theSection);
    await until(text, ({ unshared }) => unshared.length > 0);
    expect(text.getState().unshared).toEqual([SECTION]);
    expect(server.seen).toEqual([]);
    text.sectionsSeen();

    expect(text.getState().unshared).toEqual([]);
    await vi.waitFor(() => expect(server.seen).toEqual([SECTION]));
  });

  it("are not counted twice when the server sends the whole list again", async () => {
    const text = await open();
    server.typeElsewhere(theSection);
    server.tell(notice);
    await until(text, ({ unshared }) => unshared.length > 0);
    server.noticesOnJoining = [notice];
    server.closeAll(1012);
    await until(text, ({ connection }) => connection === "restarting");
    await until(text, ({ connection }) => connection === "open");

    await until(text, ({ unshared }) => unshared.length > 0);
    expect(text.getState().unshared).toEqual([SECTION]);
  });
});

describe("a copy from an earlier visit", () => {
  /** A copy as a closed tab leaves it: the stored text, and more. */
  async function leaveCopy(epoch: string | null, userId = "dana") {
    const document = new Doc();
    applyUpdate(document, server.stored);
    typeParagraph(document, "From yesterday.");
    await keepCopy({
      editor: `closed-${userId}`,
      userId,
      place: TIDES,
      epoch,
      state: encodeStateAsUpdate(document),
      at: 1,
    });
  }

  it("is merged into the text when it is of the same document", async () => {
    await leaveCopy("first");

    const text = await open();

    expect(shown(text)).toBe("The tide turns.\n\nFrom yesterday.");
    await vi.waitFor(() => expect(server.text).toContain("yesterday"));
    server.save();
    await isSaved(text);
    expect(server.text).toBe("The tide turns.\n\nFrom yesterday.");
    await vi.waitFor(async () => expect(await copiedWords()).toEqual([]));
  });

  it("stays until the server has saved its words, also when it has them already", async () => {
    await leaveCopy("first");
    server.stored = (await leftCopies("dana"))[0]!.state;
    server.savesFail = true;

    const text = await open();
    expect(shown(text)).toContain("From yesterday.");
    // The browser's database works in order, so a deletion would be done.
    await leaveCopy("first", "ravi");
    await leaveCopy("first", "ravi");
    expect(await copiedWords()).toHaveLength(1);

    server.save();
    await vi.waitFor(async () => expect(await copiedWords()).toEqual([]));
  });

  it("is only offered to copy when the text was started again since", async () => {
    await leaveCopy("before");

    const text = await open();

    expect(shown(text)).toBe("The tide turns.");
    expect(setAside(text)).toEqual([
      {
        words: "The tide turns.\n\nFrom yesterday.",
        reason: "earlier",
        kept: true,
      },
    ]);
    text.dismiss("closed-dana");
    expect(setAside(text)).toEqual([]);
    await vi.waitFor(async () => expect(await copiedWords()).toEqual([]));
  });

  it("is never shown to another account, and stays for its own", async () => {
    await leaveCopy("first", "ravi");

    const text = await open("dana");

    expect(shown(text)).toBe("The tide turns.");
    expect(setAside(text)).toEqual([]);
    expect(await copiedWords("ravi")).toEqual([
      "The tide turns.\n\nFrom yesterday.",
    ]);
  });
});

describe("a text that can't go on", () => {
  /** Has words the server doesn't have, and then this answer to a ticket. */
  async function refuseWith(error: Error, project = server.project) {
    const text = await open();
    await isSaved(text);
    server.goOffline();
    type(text, "Unsent.");
    server.ticketError = error;
    server.project = project;
    server.offline = false;
    await until(text, ({ ending }) => ending !== null);
    expect(text.getState().open).toBeNull();
    return text;
  }
  const words = "The tide turns.\n\nUnsent.";

  it.each([
    {
      why: "the person was removed",
      error: apiError(404),
      project: apiError(404),
      ending: "access",
      kept: false,
    },
    {
      why: "the person became a player",
      error: apiError(403),
      project: {},
      ending: "access",
      kept: false,
    },
    {
      why: "the record was deleted",
      error: apiError(404),
      project: { coEditingEnabled: true },
      ending: "gone",
      kept: false,
    },
    {
      why: "co-editing was turned off",
      error: apiError(404),
      project: { coEditingEnabled: false },
      ending: "turned-off",
      kept: true,
    },
    {
      why: "the session ended",
      error: apiError(401),
      project: apiError(401),
      ending: "signed-out",
      kept: true,
    },
    {
      why: "the page is from an earlier release",
      error: apiError(409, "schema_changed"),
      project: { coEditingEnabled: true },
      ending: "reload",
      kept: true,
    },
    {
      why: "the text became too complex",
      error: apiError(409, "too_complex"),
      project: { coEditingEnabled: true },
      ending: "too-complex",
      kept: true,
    },
  ])(
    "offers the unsent words to copy when $why",
    async ({ error, project, ending, kept }) => {
      const text = await refuseWith(error, project);

      expect(text.getState().ending).toBe(ending);
      expect(setAside(text)).toEqual([{ words, reason: ending, kept }]);
      await vi.waitFor(async () =>
        expect(await countUnsavedTexts("dana")).toBe(kept ? 1 : 0),
      );
    },
  );

  it("asks before the page closes while only the page has the words", async () => {
    const text = await refuseWith(apiError(404), apiError(404));
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(leave()).toBe(true);
    text.dismiss(text.getState().setAside[0]!.id);
    expect(leave()).toBe(false);
  });

  it("shows nothing and sends nothing once another account signed in", async () => {
    const text = await open();
    await isSaved(text);
    server.goOffline();
    type(text, "Dana's secret.");
    server.userId = "ravi";
    server.offline = false;

    await until(text, ({ ending }) => ending === "other-account");

    expect(text.getState()).toMatchObject({ open: null, setAside: [] });
    expect(textOf(server.stored)).toBe("The tide turns.");
    await vi.waitFor(async () =>
      expect(await copiedWords("dana")).toEqual([
        "The tide turns.\n\nDana's secret.",
      ]),
    );
  });

  it("deletes the copy and closes the text when its author signs out", async () => {
    const text = await open();
    await isSaved(text);
    server.goOffline();
    type(text, "Dana's secret.");
    await vi.waitFor(async () =>
      expect(await countUnsavedTexts("dana")).toBe(1),
    );

    await forgetCopies("dana");

    expect(text.getState()).toMatchObject({
      ending: "other-account",
      open: null,
      setAside: [],
    });
    await vi.waitFor(async () => expect(await copiedWords("dana")).toEqual([]));
  });
});

describe("words that can't be written into the text", () => {
  it("are kept in the browser when their editor closes before saying so", async () => {
    const text = openSharedText(TIDES, "dana");
    const leave = text.view();
    await until(text, ({ connection }) => connection === "open");
    text.setUnwritten({ write: () => "> > too deep" });

    text.closeWords();
    leave();

    await vi.waitFor(async () =>
      expect((await leftCopies("dana")).map(({ words }) => words)).toEqual([
        "> > too deep",
      ]),
    );
    const again = await open();
    expect(setAside(again)).toEqual([
      { words: "> > too deep", reason: "earlier", kept: true },
    ]);
  });
});

describe("the copies of a text that can't be opened", () => {
  it("are left for the page to offer", async () => {
    server.ticketError = server.project = apiError(404);
    const text = openSharedText(TIDES, "dana");
    views.push(text.view());
    expect(hasEditorFor(TIDES)).toBe(true);

    await until(text, ({ ending }) => ending !== null);

    expect(hasEditorFor(TIDES)).toBe(false);
  });
});

describe("words that someone else's change removes", () => {
  /** Deletes the last paragraph, as a restored version can. */
  const deleteLast = (document: Doc) => {
    const fragment = document.getXmlFragment(COLLAB_FRAGMENT);
    fragment.delete(fragment.length - 1, 1);
  };

  it("are offered when they were not saved yet", async () => {
    const text = await open();
    await isSaved(text);
    type(text, "Gulls cry.");
    await vi.waitFor(() => expect(server.text).toContain("Gulls cry."));

    server.typeElsewhere(deleteLast);

    await until(text, ({ setAside }) => setAside.length > 0);
    expect(shown(text)).toBe("The tide turns.");
    expect(setAside(text)).toEqual([
      { words: "Gulls cry.", reason: "removed", kept: false },
    ]);
  });

  it("are not offered once they were saved, because the history has them", async () => {
    const text = await open();
    await isSaved(text);
    type(text, "Gulls cry.");
    await vi.waitFor(() => expect(server.text).toContain("Gulls cry."));
    server.save();
    await isSaved(text);
    // Something unsaved, so that only the deleted words were saved.
    typeFirst(text, "Now ");

    server.typeElsewhere(deleteLast);

    await vi.waitFor(() => expect(shown(text)).not.toContain("Gulls"));
    expect(setAside(text)).toEqual([]);
  });

  it("are not offered when the change puts them elsewhere in the text", async () => {
    const text = await open();
    await isSaved(text);
    type(text, "Gulls cry.");
    await vi.waitFor(() => expect(server.text).toContain("Gulls cry."));

    server.typeElsewhere((document) =>
      document.transact(() => {
        deleteLast(document);
        typeParagraph(document, "Then: Gulls cry.");
      }),
    );

    await vi.waitFor(() => expect(shown(text)).toContain("Then:"));
    expect(setAside(text)).toEqual([]);
  });
});

describe("a text that starts again", () => {
  it("sets the unsaved words aside and shows the new document", async () => {
    const text = await open();
    await isSaved(text);
    server.savesFail = true;
    type(text, "Not saved.");
    server.startAgain("Repaired.", "second");

    await until(
      text,
      ({ open }) => open !== null && shown(text) === "Repaired.",
    );

    expect(setAside(text)).toEqual([
      {
        words: "The tide turns.\n\nNot saved.",
        reason: "started-again",
        kept: true,
      },
    ]);
  });

  it("sets nothing aside when everything was saved", async () => {
    const text = await open();
    await isSaved(text);
    server.startAgain("Repaired.", "second");

    await until(
      text,
      ({ open }) => open !== null && shown(text) === "Repaired.",
    );

    expect(setAside(text)).toEqual([]);
  });

  it("sets aside what was too large, and goes on with the server's text", async () => {
    const text = await open();
    await isSaved(text);
    server.messageBytes = 1_000;
    const long = "Far too much. ".repeat(200).trim();

    type(text, long);

    await until(text, ({ setAside }) => setAside.length > 0);
    await until(text, ({ open }) => open !== null);
    expect(shown(text)).toBe("The tide turns.");
    expect(setAside(text)).toEqual([
      { words: `The tide turns.\n\n${long}`, reason: "too-large", kept: true },
    ]);
  });

  it("sets unsent words aside when the world became read-only", async () => {
    const text = await open();
    await isSaved(text);
    server.goOffline();
    type(text, "Too late.");
    server.mode = "read";
    server.offline = false;

    await until(text, ({ connection }) => connection === "open");

    expect(text.getState()).toMatchObject({ mode: "read" });
    expect(shown(text)).toBe("The tide turns.");
    expect(setAside(text)).toEqual([
      {
        words: "The tide turns.\n\nToo late.",
        reason: "read-only",
        kept: true,
      },
    ]);
  });
});

it.each([
  { code: 1012, connection: "restarting" },
  { code: 4429, connection: "limited" },
])("connects again after a close with $code", async ({ code, connection }) => {
  const text = await open();
  const seen: string[] = [];
  text.subscribe(() => seen.push(text.getState().connection));

  server.closeAll(code);

  await until(text, () => seen.at(-1) === "open");
  expect(seen).toContain(connection);
});

it("sets changes aside that the server refuses with every new connection", async () => {
  const text = await open();
  await isSaved(text);
  server.refusedWord = "Refused";
  type(text, "Refused.");

  await until(text, ({ setAside }) => setAside.length > 0);
  await until(text, ({ connection }) => connection === "open");

  expect(shown(text)).toBe("The tide turns.");
  expect(setAside(text)).toEqual([
    {
      words: "The tide turns.\n\nRefused.",
      reason: "not-accepted",
      kept: true,
    },
  ]);
  const { ticketRequests } = server;
  type(text, "Accepted.");
  await vi.waitFor(() => expect(server.text).toContain("Accepted."));
  expect(server.ticketRequests).toBe(ticketRequests);
  // The next visit must not send the refused changes again.
  server.save();
  await isSaved(text);
  views.splice(0).forEach((leave) => leave());
  await vi.waitFor(async () =>
    expect((await leftCopies("dana")).map(({ epoch }) => epoch)).toEqual([
      null,
    ]),
  );
});

it("goes on with the document when the server only restarts, however often", async () => {
  const text = await open();
  await isSaved(text);
  server.savesFail = true;
  type(text, "Typed on.");
  const { document } = text.getState().open!;

  for (let restarts = 0; restarts < 6; restarts += 1) {
    const { ticketRequests } = server;
    server.closeAll(1012);
    await vi.waitFor(() =>
      expect(server.ticketRequests).toBeGreaterThan(ticketRequests),
    );
    await until(text, ({ connection }) => connection === "open");
  }

  expect(text.getState().open!.document).toBe(document);
  expect(setAside(text)).toEqual([]);
  server.savesFail = false;
  server.save();
  await isSaved(text);
  expect(server.text).toBe("The tide turns.\n\nTyped on.");
});

it("waits longer each time while the server keeps saying that access changed", async () => {
  Object.assign(SOCKET_TIMES, { firstRetryMs: 60, longestRetryMs: 5_000 });
  vi.spyOn(Math, "random").mockReturnValue(1);
  const text = await open();
  const closedAt: number[] = [];
  const askedAt: number[] = [];

  for (let closes = 0; closes < 3; closes += 1) {
    const { ticketRequests } = server;
    closedAt.push(performance.now());
    server.closeAll(4403);
    await vi.waitFor(
      () => expect(server.ticketRequests).toBe(ticketRequests + 1),
      { interval: 5 },
    );
    askedAt.push(performance.now());
    await until(text, ({ connection }) => connection === "open");
  }

  const waits = closedAt.map((at, index) => askedAt[index]! - at);
  expect(waits[1]).toBeGreaterThanOrEqual(115);
  expect(waits[2]).toBeGreaterThanOrEqual(235);
});

describe("copies in a browser whose database is slow or never answers", () => {
  /** Holds back every answer about copies until `answer` is called. */
  function holdReads() {
    const waiting: (() => void)[] = [];
    const getAll = IDBIndex.prototype.getAll;
    const held = vi
      .spyOn(IDBIndex.prototype, "getAll")
      .mockImplementation(function (this: IDBIndex, query) {
        const { objectStore } = this;
        const request = {} as IDBRequest<unknown[]>;
        const { transaction } = objectStore;
        const real = getAll.call(this, query);
        real.onsuccess = () =>
          Object.defineProperty(request, "result", { value: real.result });
        let complete: (() => void) | null = null;
        Object.defineProperty(transaction, "oncomplete", {
          set: (listener: () => void) => {
            complete = listener;
          },
        });
        waiting.push(() => complete?.());
        return request;
      });
    return {
      answer: () => waiting.splice(0).forEach((one) => one()),
      count: () => waiting.length,
      stop: () => held.mockRestore(),
    };
  }

  it("shows the earlier words once when the text reconnects meanwhile", async () => {
    const earlier = new Doc();
    applyUpdate(earlier, server.stored);
    typeParagraph(earlier, "From yesterday.");
    await keepCopy({
      editor: "closed-dana",
      userId: "dana",
      place: TIDES,
      epoch: "of an earlier document",
      state: encodeStateAsUpdate(earlier),
      at: 1,
    });
    const reads = holdReads();
    const text = openSharedText(TIDES, "dana");
    views.push(text.view());
    await vi.waitFor(() => expect(reads.count()).toBe(1));
    server.closeAll(1012);
    await vi.waitFor(() => expect(reads.count()).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 10));

    reads.answer();

    await until(text, ({ connection }) => connection === "open");
    await new Promise((resolve) => setTimeout(resolve, 10));
    reads.stop();
    expect(setAside(text)).toEqual([
      {
        words: "The tide turns.\n\nFrom yesterday.",
        reason: "earlier",
        kept: true,
      },
    ]);
  });

  it("opens the text without them after a while", async () => {
    COPY_TIMES.answerMs = 30;
    await keepCopy({
      editor: "closed-dana",
      userId: "dana",
      place: TIDES,
      epoch: "first",
      state: server.stored,
      at: 1,
    });
    const reads = holdReads();

    const text = await open();

    reads.stop();
    expect(shown(text)).toBe("The tide turns.");
  });
});

it("keeps the words and waits longer each time while the server is busy", async () => {
  Object.assign(SOCKET_TIMES, { firstRetryMs: 40, longestRetryMs: 5_000 });
  vi.spyOn(Math, "random").mockReturnValue(1);
  const text = await open();
  await isSaved(text);
  server.goOffline();
  type(text, "Kept.");
  server.offline = false;
  server.ticketError = apiError(503);
  const asked: number[] = [];
  vi.mocked(api).mockImplementation((async (path: string) => {
    asked.push(performance.now());
    return server.api(path);
  }) as never);

  await vi.waitFor(() => expect(asked.length).toBe(4), { timeout: 3_000 });
  const waits = asked.slice(1).map((at, index) => at - asked[index]!);
  expect(waits[1]).toBeGreaterThan(waits[0]! * 1.5);
  expect(waits[2]).toBeGreaterThan(waits[1]! * 1.5);
  expect(text.getState()).toMatchObject({
    connection: "busy",
    ending: null,
    hasUnsavedChanges: true,
  });

  server.ticketError = null;
  await isSaved(text);
  expect(server.text).toBe("The tide turns.\n\nKept.");
});

it("waits and tries again when the text is full", async () => {
  server.refusal = "full";
  const text = openSharedText(TIDES, "dana");
  views.push(text.view());
  await until(text, ({ connection }) => connection === "full");

  server.refusal = null;

  await until(text, ({ connection }) => connection === "open");
  expect(shown(text)).toBe("The tide turns.");
});
