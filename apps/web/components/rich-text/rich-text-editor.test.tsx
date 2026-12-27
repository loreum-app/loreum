import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { api } from "@/lib/api";
import {
  sectionMarker,
  type DraftSection,
} from "@loreum/rich-text/section-markers";
import { RichTextEditor } from "./rich-text-editor";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

beforeAll(() => {
  // jsdom has no layout, which the panel's position is read from.
  Range.prototype.getClientRects = () => [new DOMRect()] as never;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

beforeEach(() => {
  vi.mocked(api).mockReset();
  vi.mocked(api).mockResolvedValue({ results: [] });
});

const FEAST = "feast00000000000000000000";
const MARKER = sectionMarker(FEAST);

/** Opens a text with one section and selects from `start` to the end of `end`. */
async function openAndSelect(start: string, end: string) {
  const onValueChange = vi.fn();
  render(
    <RichTextEditor
      projectSlug="reach"
      value={`Before the feast\n\n${MARKER}\n\nAfter`}
      sections={[{ id: FEAST, body: "The duke did it.", grantCount: 1 }]}
      onValueChange={onValueChange}
      aria-label="Description"
    />,
  );
  const dom = await screen.findByRole("textbox", { name: "Description" });
  const { editor } = dom as unknown as { editor: Editor };
  const at = (words: string) => {
    let found = -1;
    editor.state.doc.descendants((node, pos) => {
      if (found === -1 && node.isText && node.text!.includes(words))
        found = pos + node.text!.indexOf(words);
    });
    return found;
  };
  await act(async () => {
    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.create(editor.state.doc, at(start), at(end) + end.length),
      ),
    );
  });
  return onValueChange;
}

async function linkToUrl() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("tab", { name: "External URL" }));
  });
  fireEvent.change(screen.getByRole("textbox", { name: "URL" }), {
    target: { value: "https://example.com" },
  });
}

it("links only the words on the side of a section's edge where the selection began", async () => {
  const onValueChange = await openAndSelect("the feast", "The duke");
  await linkToUrl();
  const shown = screen.getByRole("textbox", { name: "Shown text" });
  expect(shown).toHaveValue("the feast");
  fireEvent.change(shown, { target: { value: "a feast" } });
  await act(async () => {
    fireEvent.submit(screen.getByRole("textbox", { name: "URL" }));
  });
  expect(onValueChange).toHaveBeenLastCalledWith(
    `Before [a feast](https://example.com)\n\n${MARKER}\n\nAfter`,
    [{ id: FEAST, body: "The duke did it.", grantCount: 1 }],
  );
});

it("does not put a whole section between the selected words into a link's text", async () => {
  await openAndSelect("the feast", "After");
  await linkToUrl();
  expect(screen.getByRole("textbox", { name: "Shown text" })).toHaveValue(
    "the feast",
  );
});

const TOO_DEEP = `${">".repeat(201)} deep`;

/** A form around the editor that keeps what it reports. */
function Form({
  text,
  sections,
  onChange,
}: {
  text: string;
  sections?: DraftSection[];
  onChange?: (value: string, sections: DraftSection[]) => void;
}) {
  const [draft, setDraft] = useState({ text, sections });
  return (
    <RichTextEditor
      projectSlug="reach"
      value={draft.text}
      sections={draft.sections}
      onValueChange={(value, changed) => {
        setDraft({ text: value, sections: sections && changed });
        onChange?.(value, changed);
      }}
      aria-label="Description"
    />
  );
}

it("opens a text that is too complex as Markdown, and keeps what is typed", async () => {
  const onChange = vi.fn();
  render(<Form text={TOO_DEEP} onChange={onChange} />);
  expect(await screen.findByText(/too complex to show/)).toBeInTheDocument();
  const source = screen.getByRole("combobox", { name: "Description" });
  expect(source).toHaveValue(TOO_DEEP);
  expect(source).not.toHaveFocus();
  expect(onChange).not.toHaveBeenCalled();

  fireEvent.change(source, { target: { value: `${TOO_DEEP} words` } });
  expect(onChange).toHaveBeenLastCalledWith(`${TOO_DEEP} words`, []);
});

it("shows the text with formatting again once it is simple enough", async () => {
  render(<Form text={TOO_DEEP} />);
  await screen.findByText(/too complex to show/);
  const toggle = () =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /markdown/i }));
    });
  await toggle();
  expect(screen.getByText(/too complex to show/)).toBeInTheDocument();

  fireEvent.change(screen.getByRole("combobox", { name: "Description" }), {
    target: { value: "> simple" },
  });
  await toggle();
  expect(screen.queryByText(/too complex to show/)).not.toBeInTheDocument();
  expect(screen.getByText("simple").closest("blockquote")).not.toBeNull();
});

it("lets the text of a secret section be edited when it is too complex", async () => {
  const onChange = vi.fn();
  render(
    <Form
      text={`Before\n\n${MARKER}`}
      sections={[{ id: FEAST, body: TOO_DEEP, grantCount: 1 }]}
      onChange={onChange}
    />,
  );
  const secret = await screen.findByRole("combobox", {
    name: "Secret section 1",
  });
  expect(secret).toHaveValue(TOO_DEEP);
  fireEvent.change(secret, { target: { value: "The duke did it." } });
  expect(onChange).toHaveBeenLastCalledWith(`Before\n\n${MARKER}`, [
    { id: FEAST, body: "The duke did it.", grantCount: 1 },
  ]);
});

async function openEditor(text: string, onChange = vi.fn()) {
  render(<Form text={text} onChange={onChange} />);
  const dom = await screen.findByRole("textbox", { name: "Description" });
  return { editor: (dom as unknown as { editor: Editor }).editor, onChange };
}

it("pastes a text that is too complex as plain lines", async () => {
  const { editor, onChange } = await openEditor("");
  const { view } = editor;
  const slice = view.someProp("clipboardTextParser", (parse) =>
    parse(TOO_DEEP, view.state.selection.$from, false, view),
  )!;
  await act(async () => {
    view.dispatch(view.state.tr.replaceSelection(slice));
  });
  expect(editor.state.doc.textContent).toBe(TOO_DEEP);
  expect(onChange).toHaveBeenLastCalledWith(
    expect.stringContaining("deep"),
    [],
  );
});

it("says so when a change can't be saved, until it is undone", async () => {
  const { editor, onChange } = await openEditor("One");
  const { schema } = editor;
  let nested = schema.nodes.paragraph!.create(null, schema.text("deep"));
  for (let i = 0; i < 201; i++)
    nested = schema.nodes.blockquote!.create(null, nested);
  await act(async () => {
    editor.view.dispatch(editor.state.tr.insert(0, nested));
  });
  expect(screen.getByRole("alert")).toHaveTextContent("can't be saved");
  expect(onChange).not.toHaveBeenCalled();
  await act(async () => {
    editor.commands.undo();
  });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(editor.state.doc.textContent).toBe("One");
});

it("keeps a line break at the end of the text until words follow it", async () => {
  const { editor, onChange } = await openEditor("One");
  const report = async (edit: () => void) => {
    await act(async () => edit());
    return (onChange.mock.lastCall as [string] | undefined)?.[0];
  };
  await report(() => editor.commands.insertContentAt(4, " two"));
  await report(() => editor.commands.setTextSelection(8));
  expect(await report(() => editor.commands.setHardBreak())).toBe("One two");
  expect(editor.state.doc.firstChild!.lastChild!.type.name).toBe("hardBreak");
  expect(await report(() => editor.commands.insertContent("more"))).toBe(
    "One two\\\nmore",
  );
});
