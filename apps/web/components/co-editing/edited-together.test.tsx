import "fake-indexeddb/auto";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { OnlyAuthorsReadContext } from "@/components/rich-text/secret-section";
import {
  COLLAB_FRAGMENT,
  type CollabPerson,
  type MyWorldMembership,
  type Project,
} from "@loreum/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import {
  forgetCopies,
  keepCopy,
  leftCopies,
} from "@/lib/co-editing/kept-copies";
import { SOCKET_TIMES } from "@/lib/co-editing/socket";
import { writeDraft } from "@/lib/drafts";
import { MembershipProvider } from "@/lib/membership-context";
import { ProjectProvider } from "@/lib/project-context";
import {
  apiError,
  addSection,
  CoEditingServer,
  PageSocket,
  stateOf,
  TIDES,
  typeParagraph,
} from "@/lib/testing/co-editing-server";
import { LiveParts } from "@/lib/live/live-page";
import { UnsavedChangesDialog } from "../unsaved-changes-dialog";
import { EditableSection, useSectionEdit } from "../workspace/section-edit";
import { EditedTogether } from "./edited-together";
// Loaded before the first test, whose time the download would count against.
import "./text-together";

vi.mock("next/navigation", () => ({
  usePathname: () => "/projects/saltmere/lore/tides",
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "dana" } }),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const DRAFT_KEY = "project-1/article-1/content";
const usualTimes = { ...SOCKET_TIMES };
let server: CoEditingServer;

beforeEach(() => {
  localStorage.clear();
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
  cleanup();
  await forgetCopies("dana");
  await new Promise((resolve) => setTimeout(resolve));
  Object.assign(SOCKET_TIMES, usualTimes);
  vi.unstubAllGlobals();
});

const reload = vi.fn(() => Promise.resolve());

function show({
  coEditingEnabled = true,
  membership = null,
  otherSection = null,
  onlyAuthorsRead = false,
}: {
  coEditingEnabled?: boolean;
  membership?: Partial<MyWorldMembership> | null;
  /** Another section of the same page. */
  otherSection?: React.ReactNode;
  onlyAuthorsRead?: boolean;
} = {}) {
  const project = {
    id: TIDES.projectId,
    slug: TIDES.projectSlug,
    readOnlySince: null,
    coEditingEnabled,
    secretSectionsEnabled: true,
  } as Project;
  return render(
    <MembershipProvider value={membership as MyWorldMembership | null}>
      <ProjectProvider value={{ project, setProject: () => {} }}>
        <LiveParts
          live={false}
          model="LoreArticle"
          id={TIDES.id}
          beginEditing={() => () => {}}
        >
          <OnlyAuthorsReadContext value={onlyAuthorsRead}>
            <EditedTogether
              text={{
                model: "LoreArticle",
                id: TIDES.id,
                field: "content",
                recordName: "Tides",
                reload,
              }}
              title="Article text"
              editLabel="article text"
              draftKey={DRAFT_KEY}
              value="The tide turns."
              sections={[]}
              readView={<p>Read view</p>}
              form={(startsOpen) => (
                <p>{startsOpen ? "The open form" : "The closed form"}</p>
              )}
            >
              {(editButton, body) => (
                <section>
                  {editButton}
                  {body}
                </section>
              )}
            </EditedTogether>
          </OnlyAuthorsReadContext>
          {otherSection}
        </LiveParts>
        <UnsavedChangesDialog />
      </ProjectProvider>
    </MembershipProvider>,
  );
}

const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));

/** Opens the text, and waits until it can be written. */
async function openEditor(): Promise<Editor> {
  press("Edit article text");
  return shownEditor();
}

async function shownEditor(): Promise<Editor> {
  const box = await screen.findByRole("textbox", { name: "Article text" });
  await screen.findByText("Saved");
  return (box as HTMLElement & { editor: Editor }).editor;
}

const type = (editor: Editor, words: string) =>
  act(() => {
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: words }],
    });
  });

const wordsToCopy = () =>
  screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Your words" });

describe("choosing the editor", () => {
  it("shows the form while live editing is turned off", () => {
    show({ coEditingEnabled: false });

    expect(document.body.textContent).toBe("The closed form");
    expect(server.ticketRequests).toBe(0);
  });

  it("shows the form to a player", () => {
    show({ membership: { role: "PLAYER", status: "ACTIVE" } });

    expect(document.body.textContent).toBe("The closed form");
    expect(server.ticketRequests).toBe(0);
  });

  it("opens the form for a text that is too complex to edit together", async () => {
    server.ticketError = apiError(409, "too_complex");
    show();
    press("Edit article text");

    await screen.findByText("The open form");
    expect(reload).toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "This text is too complex to be edited together: it has very many paragraphs, list items, or table cells, or lists and quotes deep inside one another. You can go on in its form, where you save it yourself.",
    );
  });

  it("says that Loreum is busy while a text has to wait to be opened", async () => {
    server.ticketError = apiError(503);
    show();
    press("Edit article text");

    await screen.findByText(
      "Loreum is busy right now. Trying again in a moment...",
    );
    server.ticketError = null;

    await shownEditor();
  });

  it("offers the form while the text can't be opened", async () => {
    server.offline = true;
    show();
    press("Edit article text");

    await screen.findByText("Can't reach Loreum. Trying again...");
    press("Write without live editing");

    await screen.findByText("The open form");
  });
});

describe("writing", () => {
  it("saves what is typed, and shows the article again on Done", async () => {
    show();
    const editor = await openEditor();

    type(editor, "Gulls cry.");
    expect(screen.getByText("Saving...")).toBeTruthy();
    await waitFor(() => expect(server.text).toContain("Gulls cry."));
    act(() => server.save());
    await screen.findByText("Saved");
    reload.mockClear();
    press("Done");

    await screen.findByText("Read view");
    expect(server.text).toBe("The tide turns.\n\nGulls cry.");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button("Edit article text"));
  });

  it("closes the text with Ctrl+Enter", async () => {
    show();
    const editor = await openEditor();
    fireEvent.keyDown(editor.view.dom, { key: "Enter", ctrlKey: true });

    await screen.findByText("Read view");
    expect(server.text).toBe("The tide turns.");
  });

  it("undoes a phrase in one step, and leaves what others typed meanwhile", async () => {
    show();
    const editor = await openEditor();
    const letters = (words: string) => {
      for (const letter of words)
        act(() => {
          editor.view.dispatch(editor.state.tr.insertText(letter));
        });
    };
    act(() => {
      editor.commands.setTextSelection(1);
    });

    letters("Slo");
    act(() =>
      server.typeElsewhere((document) => typeParagraph(document, "Gulls cry.")),
    );
    await waitFor(() => expect(editor.getText()).toContain("Gulls cry."));
    act(() => {
      editor.commands.setTextSelection(4);
    });
    letters("wly ");
    await waitFor(() =>
      expect(server.text).toBe("Slowly The tide turns.\n\nGulls cry."),
    );
    act(() => {
      editor.commands.undo();
    });

    await waitFor(() =>
      expect(server.text).toBe("The tide turns.\n\nGulls cry."),
    );
  });

  it("names the others once each, and says who only reads", async () => {
    show();
    await openEditor();
    const person = (
      connectionId: string,
      userId: string,
      name: string,
      mode: CollabPerson["mode"] = "edit",
    ): CollabPerson => ({ connectionId, userId, name, mode, avatarUrl: null });
    act(() =>
      server.showPeople(
        [
          person("a", "dana", "Dana"),
          person("b", "ravi", "Ravi"),
          person("c", "ravi", "Ravi"),
          person("d", "mira", "Mira", "read"),
        ],
        "a",
      ),
    );

    await screen.findByRole("list", { name: "Here now" });
    expect(
      screen.getAllByRole("listitem").map((item) => item.getAttribute("title")),
    ).toEqual(["Ravi", "Mira, reading", "Dana (you)"]);
  });

  it("says that nobody can read a copied or returned secret section, until the author has seen it", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    show();
    await openEditor();
    act(() => server.typeElsewhere((document) => addSection(document, id)));
    act(() => server.tell({ type: "sections-separated", ids: [id] }));

    await screen.findByText(
      "Nobody but the authors can read one of the secret sections in this text until an author shares it. It is a copy, or it came back after it was removed.",
    );
    expect(server.seen).toEqual([]);
    press("Got it");

    expect(screen.queryByText(/Nobody but the authors/)).toBeNull();
    await waitFor(() => expect(server.seen).toEqual([id]));
  });

  it("doesn't suggest sharing a copied secret section of a text that only authors read", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    show({ onlyAuthorsRead: true });
    await openEditor();
    act(() => server.typeElsewhere((document) => addSection(document, id)));
    act(() => server.tell({ type: "sections-separated", ids: [id] }));

    await screen.findByRole("group", { name: "Secret section" });
    expect(screen.queryByText(/until an author shares/)).toBeNull();
    expect(screen.queryByText(/You can share it/)).toBeNull();
  });

  it("closes a text at once that already held unsaved changes, when nothing was typed", async () => {
    server.unsaved = { reason: "too_long", message: "This text is too long." };
    show();
    press("Edit article text");
    await screen.findByText(
      "This text already had changes that are not saved yet. This text is too long.",
    );
    press("Done");

    await screen.findByText("Read view");
  });
});

describe("when a save doesn't get through", () => {
  it("keeps the words while offline, and saves them after closing the text", async () => {
    show();
    const editor = await openEditor();
    act(() => server.goOffline());
    type(editor, "Gulls cry.");
    await screen.findByText(
      "Can't reach Loreum. Keep writing: your changes are kept in this browser and saved when you reconnect.",
    );

    act(() => {
      server.offline = false;
    });

    await screen.findByText("Saved");
    expect(server.text).toBe("The tide turns.\n\nGulls cry.");
  });

  it("says why readers don't see the text, and lets its author close it", async () => {
    show();
    const editor = await openEditor();
    server.unsaved = { reason: "too_long", message: "This text is too long." };
    type(editor, "Too much.");
    await waitFor(() => expect(server.text).toContain("Too much."));
    press("Done");

    await screen.findByText("Not saved yet. This text is too long.");
    await screen.findByText(
      "Readers don't see your last changes yet. You can close the text and go on later.",
    );
    press("Close anyway");

    await screen.findByText("Read view");
  });

  it("asks before closing the text while only the page has some of the words", async () => {
    show();
    const editor = await openEditor();
    type(editor, "Gulls cry.");
    await waitFor(() => expect(server.text).toContain("Gulls cry."));
    act(() =>
      server.typeElsewhere((document) => {
        const fragment = document.getXmlFragment(COLLAB_FRAGMENT);
        fragment.delete(fragment.length - 1, 1);
      }),
    );
    await wordsToCopy();
    server.unsaved = { reason: "too_long", message: "This text is too long." };
    type(editor, "Too much.");
    await waitFor(() => expect(server.text).toContain("Too much."));
    press("Done");
    fireEvent.click(
      await screen.findByRole("button", { name: "Close anyway" }),
    );

    fireEvent.click(await screen.findByRole("button", { name: "Stay" }));
    expect((await wordsToCopy()).value).toBe("Gulls cry.");
    press("Close anyway");
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));

    await screen.findByText("Read view");
  });

  it("shows the words of someone who lost access, to be copied", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    show();
    const editor = await openEditor();
    server.savesFail = true;
    type(editor, "Gulls cry.");
    await screen.findByText("Saving...");
    server.ticketError = apiError(404);
    server.project = apiError(404);
    act(() => server.closeAll(4403));

    expect((await wordsToCopy()).value).toBe("The tide turns.\n\nGulls cry.");
    expect(document.activeElement).toBe(await wordsToCopy());
    expect(screen.getByText(/Your access to this world changed/)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Article text" })).toBeNull();
    press("Copy");
    await screen.findByText("Copied.");
    expect(writeText).toHaveBeenCalledWith("The tide turns.\n\nGulls cry.");
    press("Dismiss");
    expect(screen.queryByText("Copied.")).toBeNull();
  });

  it("shows unsaved words before the form, when live editing is turned off", async () => {
    show();
    const editor = await openEditor();
    server.savesFail = true;
    type(editor, "Gulls cry.");
    await screen.findByText("Saving...");
    server.ticketError = apiError(404);
    server.project = { coEditingEnabled: false };
    act(() => server.closeAll(1012));

    expect((await wordsToCopy()).value).toBe("The tide turns.\n\nGulls cry.");
    press("Open the form");

    await screen.findByText("The open form");
  });

  it("goes on with the unsaved words after signing in again", async () => {
    show();
    const editor = await openEditor();
    server.savesFail = true;
    type(editor, "Gulls cry.");
    await screen.findByText("Saving...");
    server.ticketError = apiError(401);
    act(() => server.closeAll(4403));
    await screen.findByText(/You are signed out/);

    server.ticketError = null;
    server.savesFail = false;
    // Without the server's memory, only the browser's copy has the words.
    server.stored = stateOf("The tide turns.");
    press("Go on writing");

    await shownEditor();
    expect(server.text).toContain("Gulls cry.");
    expect(screen.queryByRole("textbox", { name: "Your words" })).toBeNull();
  });
});

it("leads from the status to words that someone else's change removed", async () => {
  show();
  const editor = await openEditor();
  type(editor, "Gulls cry.");
  await waitFor(() => expect(server.text).toContain("Gulls cry."));
  act(() =>
    server.typeElsewhere((document) => {
      const fragment = document.getXmlFragment(COLLAB_FRAGMENT);
      fragment.delete(fragment.length - 1, 1);
    }),
  );

  const words = await wordsToCopy();
  press("Show the words that were not saved");

  expect(words.value).toBe("Gulls cry.");
  expect(document.activeElement).toBe(words);
  press("Dismiss");
  expect(screen.queryByRole("button", { name: /Show the words/ })).toBeNull();
});

describe("changes from an earlier visit", () => {
  it("opens the text for changes that were never saved, and saves them", async () => {
    const state = await earlierState("Gulls cry.");
    await keepCopy({
      editor: "closed-tab",
      userId: "dana",
      place: TIDES,
      epoch: "first",
      state,
      at: 1,
    });
    show();

    await waitFor(() =>
      expect(server.text).toBe("The tide turns.\n\nGulls cry."),
    );
    expect(
      screen.getByRole("textbox", { name: "Article text" }).textContent,
    ).toContain("Gulls cry.");
  });

  it("offers a draft of the form with Save to be copied, once", async () => {
    writeDraft(DRAFT_KEY, "An older draft.");
    show();

    expect((await wordsToCopy()).value).toBe("An older draft.");
    press("Dismiss");
    cleanup();
    show();

    expect(screen.queryByRole("textbox", { name: "Your words" })).toBeNull();
  });
});

describe("Markdown", () => {
  // The editor with formatting is hidden by a class that jsdom doesn't know.
  const source = () => document.querySelector("textarea")!;

  it("keeps what others write while the author edits the source", async () => {
    show();
    await openEditor();
    press("Markdown");
    expect(source().value).toBe("The tide turns.");

    fireEvent.change(source(), {
      target: { value: "The **spring** tide turns." },
    });
    act(() =>
      server.typeElsewhere((document) => typeParagraph(document, "Gulls cry.")),
    );
    press("Markdown");

    await waitFor(() =>
      expect(server.text).toBe("The **spring** tide turns.\n\nGulls cry."),
    );
  });

  it("keeps source that is too complex when its author leaves right after typing it", async () => {
    show();
    await openEditor();
    press("Markdown");
    fireEvent.change(document.querySelector("textarea.font-mono")!, {
      target: { value: `${"> ".repeat(400)}deep` },
    });

    cleanup();

    await waitFor(async () =>
      expect((await leftCopies("dana")).map(({ words }) => words)).toEqual([
        `${"> ".repeat(400)}deep`,
      ]),
    );
  });

  it("stays in the source while it is too complex to save", async () => {
    show();
    await openEditor();
    press("Markdown");
    const tooDeep = `${"> ".repeat(400)}deep`;
    fireEvent.change(source(), { target: { value: tooDeep } });
    press("Markdown");

    await screen.findByText(/because the text is too complex/);
    expect(source().value).toBe(tooDeep);
    expect(server.text).toBe("The tide turns.");
  });
});

/** The state of a tab that closed before `words` reached the server. */
async function earlierState(words: string): Promise<Uint8Array> {
  const { applyUpdate, Doc, encodeStateAsUpdate } = await import("yjs");
  const document = new Doc();
  applyUpdate(document, server.stored);
  typeParagraph(document, words);
  return encodeStateAsUpdate(document);
}

describe("one section open at a time", () => {
  function SummarySection() {
    const section = useSectionEdit({
      draftKey: "project-1/article-1/summary",
      initial: "About tides",
      onSave: async () => {},
    });
    return (
      <EditableSection
        section={section}
        title="Summary"
        form={
          <input
            aria-label="Summary"
            value={section.values}
            onChange={(e) => section.setValues(e.target.value)}
          />
        }
      >
        <p>About tides</p>
      </EditableSection>
    );
  }
  const summary = () => screen.getByRole("textbox", { name: "Summary" });

  /** Opens the text, and waits for the caret, which comes a frame later. */
  async function openWithCaret(): Promise<Editor> {
    const editor = await openEditor();
    await waitFor(() => expect(editor.view.dom).toHaveFocus());
    return editor;
  }

  it("saves and closes the text when another section opens, and leaves the focus there", async () => {
    show({ otherSection: <SummarySection /> });
    const editor = await openWithCaret();
    type(editor, "Gulls cry.");

    press("Edit summary");

    await screen.findByText("Read view");
    expect(server.text).toBe("The tide turns.\n\nGulls cry.");
    expect(summary()).toHaveFocus();
  });

  it("closes another section when the text opens", async () => {
    show({ otherSection: <SummarySection /> });
    press("Edit summary");

    await openEditor();

    expect(screen.queryByRole("textbox", { name: "Summary" })).toBeNull();
  });

  it("closes a text that is still opening", async () => {
    server.offline = true;
    show({ otherSection: <SummarySection /> });
    press("Edit article text");
    await screen.findByText("Can't reach Loreum. Trying again...");

    press("Edit summary");

    await screen.findByText("Read view");
    expect(summary()).toHaveFocus();
  });

  it("keeps the text open, without a warning, while readers don't have its words", async () => {
    show({ otherSection: <SummarySection /> });
    const editor = await openWithCaret();
    server.unsaved = { reason: "too_long", message: "This text is too long." };
    type(editor, "Too much.");
    await waitFor(() => expect(server.text).toContain("Too much."));

    press("Edit summary");
    await screen.findByText("Not saved yet. This text is too long.");
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(
      screen.getByRole("textbox", { name: "Article text" }).textContent,
    ).toContain("Too much.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(summary()).toHaveFocus();
  });

  it("keeps the text open when its author goes back to it before it is saved", async () => {
    show({ otherSection: <SummarySection /> });
    const editor = await openWithCaret();
    type(editor, "Gulls cry.");
    press("Edit summary");

    act(() => editor.view.dom.focus());
    await waitFor(() => expect(server.text).toContain("Gulls cry."));
    act(() => server.save());
    await screen.findByText("Saved");
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(screen.queryByText("Read view")).toBeNull();
  });

  it("keeps the text open while it shows words that were not saved", async () => {
    show({ otherSection: <SummarySection /> });
    const editor = await openWithCaret();
    type(editor, "Gulls cry.");
    await waitFor(() => expect(server.text).toContain("Gulls cry."));
    act(() =>
      server.typeElsewhere((document) => {
        const fragment = document.getXmlFragment(COLLAB_FRAGMENT);
        fragment.delete(fragment.length - 1, 1);
      }),
    );
    await wordsToCopy();
    act(() => server.save());

    press("Edit summary");
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

    expect(screen.queryByText("Read view")).toBeNull();
    expect((await wordsToCopy()).value).toContain("Gulls cry.");
  });
});
