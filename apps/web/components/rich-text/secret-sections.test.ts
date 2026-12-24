import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { CellSelection } from "@tiptap/pm/tables";
import { sectionMarker, type DraftSection } from "@/lib/text-sections";
import { documentExtensions } from "./schema";
import { loadMarkdown, serializeMarkdown, serializeSections } from "./markdown";
import { makeOrdinary, makeSection, selectedSection } from "./secret-sections";

let editor: Editor;

beforeAll(() => {
  // jsdom has no ClipboardEvent, which pasteHTML makes.
  vi.stubGlobal("ClipboardEvent", class extends Event {});
});

afterEach(() => editor.destroy());

const FEAST = "feast00000000000000000000";
const VIAL = "vial000000000000000000000";
const FEAST_LINE = sectionMarker(FEAST);

function section(
  id: string,
  body: string,
  grantCount: number | null = 2,
): DraftSection {
  return { id, body, grantCount };
}

/** Opens a text as the editor does; save returns what a form would send. */
function open(text: string, sections: DraftSection[] = []) {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    extensions: documentExtensions({ sections: true }),
  });
  const snapshot = loadMarkdown(editor, text, sections);
  return () => {
    const saved = serializeMarkdown(editor.state.doc, snapshot);
    return {
      text: saved,
      sections: serializeSections(editor.state.doc, saved, snapshot),
    };
  };
}

/** The position just before the first occurrence of `words`. */
function at(words: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.isText && node.text!.includes(words))
      found = pos + node.text!.indexOf(words);
  });
  if (found === -1) throw new Error(`"${words}" is not in the document`);
  return found;
}

function select(from: number, to = from) {
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, from, to),
    ),
  );
}

function selectSection() {
  let start = -1;
  editor.state.doc.forEach((node, offset) => {
    if (node.type.name === "restrictedSection" && start === -1) start = offset;
  });
  editor.view.dispatch(
    editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, start)),
  );
  return start;
}

function press(key: string) {
  const event = new KeyboardEvent("keydown", { key, cancelable: true });
  editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event));
}

function type(text: string) {
  const { from, to } = editor.state.selection;
  const handled = editor.view.someProp("handleTextInput", (handle) =>
    handle(editor.view, from, to, text, () => editor.state.tr.insertText(text)),
  );
  if (!handled) editor.view.dispatch(editor.state.tr.insertText(text));
}

/** What the clipboard holds after copying the selection. */
function copy(): string {
  return editor.view.serializeForClipboard(editor.state.selection.content()).dom
    .innerHTML;
}

/** Copies or cuts the selection as the browser does; returns the clipboard. */
function clip(type: "copy" | "cut"): Map<string, string> {
  const data = new Map<string, string>();
  editor.view.dom.dispatchEvent(
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
      clipboardData: {
        clearData: () => data.clear(),
        setData: (format: string, value: string) => data.set(format, value),
      },
    }),
  );
  return data;
}

/** Pastes as the browser does, with every format the clipboard holds. */
function paste(data: Map<string, string>) {
  editor.view.dom.dispatchEvent(
    Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
      clipboardData: {
        files: [],
        getData: (format: string) => data.get(format) ?? "",
      },
    }),
  );
}

/** A drag event at document position `pos`; jsdom has no layout or DragEvent. */
function dragEvent(type: string, pos: number, data: Map<string, string>) {
  editor.view.posAtCoords = () => ({ pos, inside: -1, affinity: 0 });
  return Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
    clientX: 0,
    clientY: 0,
    ctrlKey: false,
    altKey: false,
    dataTransfer: {
      files: [],
      clearData: () => data.clear(),
      setData: (format: string, value: string) => data.set(format, value),
      getData: (format: string) => data.get(format) ?? "",
    },
  });
}

/** Drags the selection to `pos`, moving it, or copying it with Ctrl or Alt. */
function dragTo(pos: number, { copying = false } = {}) {
  const { dom } = editor.view;
  const data = new Map<string, string>();
  dom.dispatchEvent(dragEvent("dragstart", editor.state.selection.from, data));
  const drop = dragEvent("drop", pos, data);
  dom.dispatchEvent(Object.assign(drop, { ctrlKey: copying, altKey: copying }));
}

function makeSelectionSecret() {
  editor.view.dispatch(makeSection(editor.state)!);
}

describe("loading and saving a text with secret sections", () => {
  const samples: Record<string, { text: string; sections: DraftSection[] }> = {
    "a section between paragraphs": {
      text: `The king died, they _said_.\n\n${FEAST_LINE}\n\nThe court mourned.\n`,
      sections: [section(FEAST, "The duke poisoned it. [[Kael|He]] saw.")],
    },
    "sections of every block, with their own spacing": {
      text: `${FEAST_LINE}\n\n\n\n* a\n* b\n${sectionMarker(VIAL)}\nAfter   \n\n`,
      sections: [
        section(
          FEAST,
          "\n# One\n\n\n+ x\n+ y\n\n| a | b |\n|--|--|\n| 1 | 2 |\n",
        ),
        section(VIAL, "- [ ] todo\n\n<b>raw</b>\n\n> quote\n> > more", null),
      ],
    },
    "Windows line endings": {
      text: `One\r\n\r\n${FEAST_LINE}\r\n\r\nTwo\r\n`,
      sections: [section(FEAST, "- a\r\n- b\r\n")],
    },
    "an empty section": {
      text: FEAST_LINE,
      sections: [section(FEAST, "")],
    },
    "a marker with no section": {
      text: `Before\n\n${sectionMarker(VIAL)}\n\nAfter`,
      sections: [],
    },
    "a marker inside a quote": {
      text: `> ${FEAST_LINE}\n\nAfter`,
      sections: [],
    },
  };

  it.each(Object.entries(samples))(
    "returns %s exactly as written",
    (_, { text, sections }) => {
      expect(open(text, sections)()).toEqual({ text, sections });
    },
  );

  it("keeps a section whose marker is inside a list item", () => {
    const save = open(`Before\n\n- x\n\n  ${FEAST_LINE}`, [
      section(FEAST, "Kept"),
    ]);
    editor.commands.insertContentAt(at("Before"), "Just ");
    expect(save()).toEqual({
      text: `Just Before\n\n- x\n\n  ${FEAST_LINE}`,
      sections: [section(FEAST, "Kept")],
    });
  });

  it("changes only the section when only the section is edited", () => {
    const save = open(`Some __bold__\n\n${FEAST_LINE}\n\n+ list\n`, [
      section(FEAST, "The duke did it.\n\n* clue\n"),
    ]);
    editor.commands.insertContentAt(at("duke"), "old ");
    expect(save()).toEqual({
      text: `Some __bold__\n\n${FEAST_LINE}\n\n+ list\n`,
      sections: [section(FEAST, "The old duke did it.\n\n* clue\n")],
    });
  });

  it("changes only the text when only the text around a section is edited", () => {
    const save = open(`Before\n\n${FEAST_LINE}\n\n+ list\n`, [
      section(FEAST, "__Untouched__\n"),
    ]);
    editor.commands.insertContentAt(at("Before"), "Long ");
    expect(save()).toEqual({
      text: `Long Before\n\n${FEAST_LINE}\n\n+ list\n`,
      sections: [section(FEAST, "__Untouched__\n")],
    });
  });

  it("does not write a line break typed at the end of a section", () => {
    const save = open(`Before\n\n${FEAST_LINE}\n`, [section(FEAST, "Kael")]);
    select(at("Kael") + 4);
    type(" saw.");
    editor.commands.setHardBreak();
    expect(save()).toEqual({
      text: `Before\n\n${FEAST_LINE}\n`,
      sections: [section(FEAST, "Kael saw.")],
    });

    type("Twice.");
    expect(save().sections).toEqual([section(FEAST, "Kael saw.\\\nTwice.")]);
  });
});

describe("making a section and making it ordinary again", () => {
  it("wraps the selected blocks as they were written", () => {
    const save = open("One\n\n* a\n* __b__\n\nTwo\n\nThree\n");
    select(at("a"), at("Two") + 1);
    makeSelectionSecret();

    const { text, sections } = save();
    const id = sections[0]!.id;
    expect(id).toMatch(/^[a-z0-9]{20,32}$/);
    expect(text).toBe(`One\n\n${sectionMarker(id)}\n\nThree\n`);
    expect(sections).toEqual([section(id, "* a\n* __b__\n\nTwo", null)]);
  });

  it("gives back the original text when the section is made ordinary", () => {
    const save = open("One\n\n* a\n\n\nTwo\n");
    select(at("a"));
    makeSelectionSecret();
    editor.view.dispatch(
      makeOrdinary(editor.state, selectedSection(editor.state)!),
    );
    expect(save()).toEqual({ text: "One\n\n* a\n\n\nTwo\n", sections: [] });
  });

  it("puts a stored section's blocks into the text as they were written", () => {
    const save = open(`One\n\n${FEAST_LINE}`, [section(FEAST, "* __a__\n")]);
    select(at("a"));
    editor.view.dispatch(
      makeOrdinary(editor.state, selectedSection(editor.state)!),
    );
    expect(save()).toEqual({ text: "One\n\n* __a__", sections: [] });
  });

  it("does not make a section around another one", () => {
    open(`One\n\n${FEAST_LINE}\n\nTwo`, [section(FEAST, "Secret")]);
    select(at("One"), at("Two"));
    expect(makeSection(editor.state)).toBeNull();
    select(at("Secret"));
    expect(makeSection(editor.state)).toBeNull();
  });

  it("undoes and redoes making a section with the same id", () => {
    const save = open("One\n\nTwo");
    select(at("Two"));
    makeSelectionSecret();
    const made = save();
    editor.commands.undo();
    expect(save()).toEqual({ text: "One\n\nTwo", sections: [] });
    editor.commands.redo();
    expect(save()).toEqual(made);
  });
});

describe("copying and moving a section", () => {
  const text = `One\n\n${FEAST_LINE}\n\nTwo`;
  const sections = [section(FEAST, "The duke did it.")];

  it("gives a pasted copy an id of its own, shared with nobody", () => {
    const save = open(text, sections);
    selectSection();
    const html = copy();
    select(at("One"));
    editor.view.pasteHTML(html);

    const saved = save();
    const id = saved.sections[0]!.id;
    expect(id).not.toBe(FEAST);
    expect(saved).toEqual({
      text: `${sectionMarker(id)}\n\nOne\n\n${FEAST_LINE}\n\nTwo`,
      sections: [section(id, "The duke did it.", null), sections[0]],
    });
  });

  it("keeps the id and grants of a section that is cut and pasted", () => {
    const save = open(text, sections);
    selectSection();
    const html = copy();
    editor.view.dispatch(editor.state.tr.deleteSelection());
    expect(save()).toEqual({ text: "One\n\nTwo", sections: [] });
    select(at("Two") + 3);
    editor.view.pasteHTML(html);
    expect(save()).toEqual({ text: `One\n\nTwo\n\n${FEAST_LINE}`, sections });
  });

  it("gives a new id to a section that came from another text", () => {
    open(`${sectionMarker(VIAL)}`, [section(VIAL, "Elsewhere")]);
    selectSection();
    const html = copy();
    editor.destroy();
    const save = open("Here", []);
    select(at("Here") + 4);
    editor.view.pasteHTML(html);
    const saved = save();
    expect(saved.sections).toEqual([
      section(saved.sections[0]!.id, "Elsewhere", null),
    ]);
    expect(saved.sections[0]!.id).not.toBe(VIAL);
  });

  it("removes the copy on undo and brings it back on redo", () => {
    const save = open(text, sections);
    selectSection();
    const html = copy();
    select(at("One"));
    editor.view.pasteHTML(html);
    const pasted = save();
    editor.commands.undo();
    expect(save()).toEqual({ text, sections });
    editor.commands.redo();
    expect(save()).toEqual(pasted);
  });

  it("pastes a section's blocks into another section without nesting", () => {
    const save = open(`${FEAST_LINE}\n\n${sectionMarker(VIAL)}`, [
      section(FEAST, "One\n\nTwo"),
      section(VIAL, "Three"),
    ]);
    selectSection();
    const html = copy();
    select(at("Three") + 5);
    editor.view.pasteHTML(html);
    const saved = save();
    expect(saved.text).toBe(`${FEAST_LINE}\n\n${sectionMarker(VIAL)}`);
    expect(saved.sections[1]!.body).toContain("Three");
    expect(saved.sections[1]!.body).toContain("Two");
  });

  it("puts a section pasted in a list after the list, still secret", () => {
    const save = open(`- item\n\n${FEAST_LINE}`, sections);
    selectSection();
    const html = copy();
    select(at("item") + 2);
    editor.view.pasteHTML(html);
    const saved = save();
    expect(saved.text).toBe(
      `- item\n\n${sectionMarker(saved.sections[0]!.id)}\n\n${FEAST_LINE}`,
    );
  });

  it("keeps paragraphs copied out of a section secret", () => {
    const save = open(`One\n\n${FEAST_LINE}`, [
      section(FEAST, "First clue\n\nSecond clue"),
    ]);
    select(at("clue"), at("Second") + 6);
    const html = copy();
    select(at("One") + 3);
    editor.view.pasteHTML(html);
    const saved = save();
    const id = saved.sections[0]!.id;
    expect(saved.text).toBe(`One\n\n${sectionMarker(id)}\n\n${FEAST_LINE}`);
    expect(saved.sections[0]!.body).toBe("clue\n\nSecond");
  });

  it("keeps words copied from a paragraph of a section secret outside it", () => {
    const save = open(text, sections);
    select(at("duke"), at("duke") + 4);
    const html = copy();
    select(at("One") + 3);
    editor.view.pasteHTML(html);
    const saved = save();
    const id = saved.sections[0]!.id;
    expect(id).not.toBe(FEAST);
    expect(saved).toEqual({
      text: `One\n\n${sectionMarker(id)}\n\n${FEAST_LINE}\n\nTwo`,
      sections: [section(id, "duke", null), ...sections],
    });
  });

  it("pastes words copied from a section into the same sentence of it as words", () => {
    const save = open(text, sections);
    select(at("duke"), at("duke") + 4);
    const html = copy();
    select(at(" did"));
    editor.view.pasteHTML(html);
    expect(save()).toEqual({
      text,
      sections: [section(FEAST, "The dukeduke did it.")],
    });
  });

  it("keeps a record link copied from a section secret", () => {
    const save = open(`One\n\n${FEAST_LINE}`, [section(FEAST, "By [[Kael]]")]);
    const link = at("By ") + 3;
    editor.view.dispatch(
      editor.state.tr.setSelection(
        NodeSelection.create(editor.state.doc, link),
      ),
    );
    const html = copy();
    select(at("One") + 3);
    editor.view.pasteHTML(html);
    const saved = save();
    const id = saved.sections[0]!.id;
    expect(saved.text).toBe(`One\n\n${sectionMarker(id)}\n\n${FEAST_LINE}`);
    expect(saved.sections[0]!.body).toBe("[[Kael]]");
  });

  it("keeps table cells copied from a section secret", () => {
    const save = open(`One\n\n${FEAST_LINE}`, [
      section(FEAST, "| a | b |\n| --- | --- |\n| c | d |"),
    ]);
    const cells = ["a", "c"].map((word) => at(word) - 2);
    editor.view.dispatch(
      editor.state.tr.setSelection(
        CellSelection.create(editor.state.doc, cells[0]!, cells[1]),
      ),
    );
    const html = copy();
    select(at("One") + 3);
    editor.view.pasteHTML(html);
    const saved = save();
    expect(saved.text).toBe(
      `One\n\n${sectionMarker(saved.sections[0]!.id)}\n\n${FEAST_LINE}`,
    );
    expect(saved.sections[0]!.body).toBe("| a |\n| - |\n| c |");
  });

  it("puts words copied from a section after a code block, still secret", () => {
    const save = open(`\`\`\`\nCODE\n\`\`\`\n\n${FEAST_LINE}`, sections);
    select(at("duke"), at("duke") + 4);
    const html = copy();
    select(at("CODE") + 2);
    paste(
      new Map([
        ["text/html", html],
        ["text/plain", "duke"],
      ]),
    );
    const saved = save();
    const id = saved.sections[0]!.id;
    expect(saved.text).toBe(
      `\`\`\`\nCODE\n\`\`\`\n\n${sectionMarker(id)}\n\n${FEAST_LINE}`,
    );
    expect(saved.sections[0]!.body).toBe("duke");
  });

  it("completes a list item that was cut off when it leaves a section", () => {
    const save = open(`One\n\n${FEAST_LINE}`, [
      section(FEAST, "- Outer\n  - Inner\n- Last"),
    ]);
    select(at("Inner"), at("Last") + 4);
    const html = copy();
    select(at("One") + 3);
    editor.view.pasteHTML(html);
    expect(() => editor.state.doc.check()).not.toThrow();
    expect(save().sections[0]!.body).toContain("Inner");
  });
});

describe("editing at the edges of a section", () => {
  const text = `Before the feast\n\n${FEAST_LINE}\n\nAfter the feast`;
  const sections = [section(FEAST, "The duke did it.\n\nKael saw.")];

  it.each(["Backspace", "Delete"])(
    "keeps the rest of a section secret when %s deletes across its start",
    (key) => {
      const save = open(text, sections);
      select(at(" the feast"), at("did it"));
      press(key);
      expect(save()).toEqual({
        text: `Before\n\n${FEAST_LINE}\n\nAfter the feast`,
        sections: [section(FEAST, "did it.\n\nKael saw.")],
      });
    },
  );

  it("keeps the text after a section ordinary when deleting across its end", () => {
    const save = open(text, sections);
    select(at(" saw"), at("After") + 6);
    press("Backspace");
    expect(save()).toEqual({
      text: `Before the feast\n\n${FEAST_LINE}\n\nthe feast`,
      sections: [section(FEAST, "The duke did it.\n\nKael")],
    });
  });

  it("replaces a selection across an edge with typed text, on the side it began", () => {
    const save = open(text, sections);
    select(at(" the feast"), at("did it"));
    type("X");
    expect(save()).toEqual({
      text: `BeforeX\n\n${FEAST_LINE}\n\nAfter the feast`,
      sections: [section(FEAST, "did it.\n\nKael saw.")],
    });
  });

  it("deletes a section that the selection covers to its last word", () => {
    const save = open(text, sections);
    select(at(" the feast"), at("saw.") + 4);
    press("Delete");
    expect(save()).toEqual({
      text: "Before\n\nAfter the feast",
      sections: [],
    });
  });

  it("refuses any other edit that would move secret text out", () => {
    const save = open(text, sections);
    editor.view.dispatch(editor.state.tr.delete(at("the feast"), at("did it")));
    expect(save()).toEqual({ text, sections });
  });

  it("does nothing on Backspace at the start of a section", () => {
    const save = open(text, sections);
    select(at("The duke"));
    press("Backspace");
    expect(save()).toEqual({ text, sections });
  });

  it("does not join the text after a section into it on Backspace", () => {
    const save = open(text, sections);
    select(at("After"));
    press("Backspace");
    expect(save()).toEqual({ text, sections });
  });

  it("does not join a section into the text before it on Delete", () => {
    const save = open(text, sections);
    select(at("Before") + "Before the feast".length);
    press("Delete");
    expect(save()).toEqual({ text, sections });
  });

  it("stays in the section on Enter in an empty line between its paragraphs", () => {
    const save = open(text, sections);
    select(at("did it.") + 7);
    press("Enter");
    press("Enter");
    type("Really.");
    expect(save()).toEqual({
      text,
      sections: [section(FEAST, "The duke did it.\n\nReally.\n\nKael saw.")],
    });
  });

  it("leaves the section on Enter in its empty last line", () => {
    const save = open(text, sections);
    select(at("saw.") + 4);
    press("Enter");
    press("Enter");
    type("Outside");
    expect(save()).toEqual({
      text: `Before the feast\n\n${FEAST_LINE}\n\nOutside\n\nAfter the feast`,
      sections,
    });
  });

  it("removes an empty section on Backspace, and undo restores it", () => {
    const save = open("One");
    select(at("One") + 3);
    press("Enter");
    makeSelectionSecret();
    expect(save().sections).toHaveLength(1);
    // As a pause between the two edits does.
    editor.view.dispatch(closeHistory(editor.state.tr));
    press("Backspace");
    expect(save()).toEqual({ text: "One", sections: [] });
    editor.commands.undo();
    expect(save().sections).toHaveLength(1);
  });

  it("removes a deleted section and restores it with its id on undo", () => {
    const save = open(text, sections);
    selectSection();
    press("Backspace");
    expect(save()).toEqual({
      text: "Before the feast\n\nAfter the feast",
      sections: [],
    });
    editor.commands.undo();
    expect(save()).toEqual({ text, sections });
  });
});

describe("pasting secret text over a selection", () => {
  const VIAL_LINE = sectionMarker(VIAL);
  const sections = [section(FEAST, "Kael saw.", 2), section(VIAL, "A vial", 1)];

  function selectNode(type: string) {
    let found = -1;
    editor.state.doc.forEach((node, offset) => {
      if (node.type.name === type && found === -1) found = offset;
    });
    editor.view.dispatch(
      editor.state.tr.setSelection(
        NodeSelection.create(editor.state.doc, found),
      ),
    );
  }

  /** Copies words of the section VIAL as the browser does. */
  function copyVial() {
    select(at("vial"), at("vial") + 4);
    return clip("copy");
  }

  it("puts it where a selected line was, apart from the section after it", () => {
    const save = open(`One\n\n---\n\n${FEAST_LINE}\n\n${VIAL_LINE}`, sections);
    const clipboard = copyVial();
    selectNode("horizontalRule");
    paste(clipboard);
    const saved = save();
    const id = saved.sections[0]!.id;
    expect(saved).toEqual({
      text: `One\n\n${sectionMarker(id)}\n\n${FEAST_LINE}\n\n${VIAL_LINE}`,
      sections: [section(id, "vial", null), ...sections],
    });
  });

  it("puts it where a selected section was, apart from the section after it", () => {
    const save = open(`One\n\n${FEAST_LINE}\n\n${VIAL_LINE}`, sections);
    const clipboard = copyVial();
    selectNode("restrictedSection");
    paste(clipboard);
    const saved = save();
    const id = saved.sections[0]!.id;
    expect(saved).toEqual({
      text: `One\n\n${sectionMarker(id)}\n\n${VIAL_LINE}`,
      sections: [section(id, "vial", null), sections[1]],
    });
  });

  it("keeps it secret over a selection from a code block into a paragraph", () => {
    const save = open(`\`\`\`\nCODE\n\`\`\`\n\nNext words\n\n${VIAL_LINE}`, [
      sections[1]!,
    ]);
    const clipboard = copyVial();
    select(at("CODE"), at("words"));
    paste(clipboard);
    const saved = save();
    expect(saved.text).toBe(
      `${sectionMarker(saved.sections[0]!.id)}\n\nwords\n\n${VIAL_LINE}`,
    );
    expect(saved.sections.map(({ body }) => body)).toEqual(["vial", "A vial"]);
  });

  it("keeps it secret when it is pasted without formatting", () => {
    const save = open(`One\n\n${VIAL_LINE}`, [sections[1]!]);
    const clipboard = copyVial();
    clipboard.delete("text/html");
    select(at("One") + 3);
    paste(clipboard);
    const saved = save();
    expect(saved.text).toBe(
      `One\n\n${sectionMarker(saved.sections[0]!.id)}\n\n${VIAL_LINE}`,
    );
    expect(saved.sections[0]!.body).toBe("vial");
  });
});

describe("dragging text into and out of a section", () => {
  const text = `Before\n\n${FEAST_LINE}\n\nAfter`;
  const sections = [section(FEAST, "First clue\n\nSecond clue\n\nThird")];

  it("keeps paragraphs dragged out of a section secret, in a new section", () => {
    const save = open(text, sections);
    select(at("First"), at("Second") + "Second clue".length);
    dragTo(at("After") + "After".length);
    const saved = save();
    const id = saved.sections[1]!.id;
    expect(id).not.toBe(FEAST);
    expect(saved).toEqual({
      text: `Before\n\n${FEAST_LINE}\n\nAfter\n\n${sectionMarker(id)}`,
      sections: [
        section(FEAST, "Third"),
        section(id, "First clue\n\nSecond clue", null),
      ],
    });
  });

  it("keeps words dragged out of a section secret", () => {
    const save = open(text, sections);
    select(at("clue"), at("clue") + 4);
    dragTo(at("After"));
    const saved = save();
    const id = saved.sections[1]!.id;
    expect(saved.text).toBe(
      `Before\n\n${FEAST_LINE}\n\n${sectionMarker(id)}\n\nAfter`,
    );
    expect(saved.sections[1]).toEqual(section(id, "clue", null));
  });

  it("drops ordinary words into the section they were dropped on", () => {
    const save = open(text, sections);
    select(at("fore"), at("fore") + 4);
    dragTo(at("Third"));
    expect(save()).toEqual({
      text: `Be\n\n${FEAST_LINE}\n\nAfter`,
      sections: [section(FEAST, "First clue\n\nSecond clue\n\nforeThird")],
    });
  });
});

describe("a marker whose section is missing", () => {
  it("keeps the marker through other edits until it is removed", () => {
    const save = open(`One\n\n${FEAST_LINE}\n\nTwo`);
    editor.commands.insertContentAt(at("One"), "Day ");
    expect(save()).toEqual({
      text: `Day One\n\n${FEAST_LINE}\n\nTwo`,
      sections: [],
    });

    editor.state.doc.forEach((node, offset) => {
      if (node.type.name === "missingSection")
        editor.view.dispatch(
          editor.state.tr.delete(offset, offset + node.nodeSize),
        );
    });
    expect(save()).toEqual({ text: "Day One\n\nTwo", sections: [] });
  });

  it("drops a marker line pasted from somewhere else", () => {
    const save = open("One", []);
    select(at("One"));
    editor.view.pasteHTML(`<div data-missing-section="${VIAL}"></div>`);
    expect(save()).toEqual({ text: "One", sections: [] });
  });
});

it("keeps a marker as written in a field that cannot hold sections", () => {
  editor = new Editor({ extensions: documentExtensions() });
  const snapshot = loadMarkdown(editor, `One\n\n${FEAST_LINE}`);
  editor.commands.insertContentAt(at("One"), "Day ");
  expect(serializeMarkdown(editor.state.doc, snapshot)).toBe(
    `Day One\n\n${FEAST_LINE}`,
  );
});

/*
 * Every edit, at every selection of a small text. Ordinary text is written in
 * capitals and secret text in small letters, a to d in one section and e to f
 * in the other, so any letter in the wrong place shows.
 */
describe("every way of changing a text", () => {
  const text = `AB\n\n${FEAST_LINE}\n\n- CD\n\n${sectionMarker(VIAL)}\n\nEF`;
  const sections = [section(FEAST, "ab\n\n- cd"), section(VIAL, "ef", 1)];

  function carets(): number[] {
    const found: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return;
      for (let i = 0; i <= node.content.size; i++) found.push(pos + 1 + i);
    });
    return found;
  }

  function reload() {
    loadMarkdown(editor, text, sections);
    editor.view.dispatch(closeHistory(editor.state.tr));
  }

  /** The letters of the ordinary text, and of each section by its id. */
  function letters() {
    const homes: [string | null, string][] = [];
    let ordinary = "";
    editor.state.doc.forEach((node) => {
      if (node.type.name === "restrictedSection")
        homes.push([node.attrs.id as string, node.textContent]);
      else ordinary += node.textContent;
    });
    return { ordinary: ordinary.replaceAll("9", ""), homes };
  }

  function selections(): [number, number][] {
    const all = carets();
    return all.flatMap((from) =>
      all.filter((to) => to >= from).map((to): [number, number] => [from, to]),
    );
  }

  const edits: Record<string, () => void> = {
    "typing a character": () => type("9"),
    "typing that starts a list": () => {
      type("-");
      type(" ");
    },
    "typing that makes a heading": () => {
      type("#");
      type(" ");
    },
    Backspace: () => press("Backspace"),
    Delete: () => press("Delete"),
    Enter: () => press("Enter"),
    Tab: () => press("Tab"),
    "the delete command": () => editor.commands.deleteSelection(),
    "replacing with a node": () =>
      editor.view.dispatch(
        editor.state.tr.replaceSelectionWith(
          editor.schema.nodes.horizontalRule!.create(),
        ),
      ),
    "replacing the range with text": () => {
      const { from, to } = editor.state.selection;
      editor.view.dispatch(
        editor.state.tr.replaceWith(from, to, editor.schema.text("9")),
      );
    },
    "inserting content": () =>
      editor.commands.insertContent("<p>9</p><p>9</p>"),
    bold: () => editor.commands.toggleBold(),
    heading: () => editor.commands.toggleHeading({ level: 2 }),
    "bulleted list": () => editor.commands.toggleBulletList(),
    "numbered list": () => editor.commands.toggleOrderedList(),
    quote: () => editor.commands.toggleBlockquote(),
    "code block": () => editor.commands.toggleCodeBlock(),
    "clearing the formatting": () => editor.commands.clearNodes(),
    "lifting a list item": () => editor.commands.liftListItem("listItem"),
    lift: () => editor.commands.lift("listItem"),
    "joining up": () => editor.commands.joinUp(),
    "joining down": () => editor.commands.joinDown(),
    "joining backward": () => editor.commands.joinBackward(),
    "joining forward": () => editor.commands.joinForward(),
    "horizontal rule": () => editor.commands.setHorizontalRule(),
    table: () => editor.commands.insertTable({ rows: 2, cols: 2 }),
  };

  it.each(Object.entries(edits))(
    "keeps text on its side of every section edge: %s",
    (name, edit) => {
      open(text, sections);
      // Every third selection, and other ones for the next edit.
      const turn = Object.keys(edits).indexOf(name);
      const some = selections().filter((_, i) => (i + turn) % 3 === 0);
      for (const [from, to] of some) {
        reload();
        const before = editor.state.doc;
        select(from, to);
        edit();
        const { ordinary, homes } = letters();
        const where = `selection ${from} to ${to}`;
        expect(ordinary, where).toMatch(/^[^a-f]*$/);
        for (const [id, inside] of homes)
          expect(inside, where).toMatch(
            id === VIAL ? /^[^A-Fa-d]*$/ : /^[^A-Fe-f]*$/,
          );
        if (!editor.state.doc.eq(before)) {
          while (!editor.state.doc.eq(before) && editor.commands.undo());
          expect(editor.state.doc.toJSON(), where).toEqual(before.toJSON());
        }
      }
    },
    60_000,
  );

  const sorted = (value: string) => [...value].sort().join("");

  it("keeps secret text secret, and loses none, when any selection is dragged anywhere", () => {
    open(text, sections);
    const targets = carets();
    editor.state.doc.forEach((_, offset) => targets.push(offset));
    // Every selection, each to a few places. All the pairs would take a minute.
    selections().forEach(([from, to], i) => {
      if (from === to) return;
      targets.forEach((target, j) => {
        if ((i + j) % 7 !== 0) return;
        reload();
        select(from, to);
        dragTo(target);
        const { ordinary, homes } = letters();
        const where = `${from} to ${to} dropped at ${target}`;
        expect(ordinary, where).toMatch(/^[^a-f]*$/);
        expect(
          sorted(ordinary + homes.map(([, inside]) => inside).join("")),
          where,
        ).toBe("ABCDEFabcdef");
      });
    });
  }, 60_000);

  it("keeps secret text secret when any selection is copied and pasted over any other", () => {
    open(text, sections);
    const all = selections();
    const clips = all.filter(([from, to]) => from < to);
    // Each clip goes over a few selections, other ones for each clip. All the
    // pairs together would take minutes.
    clips.forEach(([from, to], i) => {
      reload();
      select(from, to);
      const html = copy();
      all.forEach(([start, end], j) => {
        if ((i + j) % 101 !== 0) return;
        reload();
        select(start, end);
        editor.view.pasteHTML(html);
        expect(
          letters().ordinary,
          `${from} to ${to} pasted over ${start} to ${end}`,
        ).toMatch(/^[^a-f]*$/);
      });
    });
  }, 60_000);
});

/** The same numbers on every run, so that a failure can be repeated. */
function randomNumbers(seed: number) {
  let state = Math.imul(seed, 2654435761);
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

it("keeps secret text in a section through random cuts, copies, pastes and drops", () => {
  open("A", []);
  for (let seed = 1; seed <= 300; seed++) {
    const random = randomNumbers(seed);
    const pick = <T>(items: readonly T[]): T => items[random(items.length)]!;

    // Capitals are ordinary and small letters are secret, in links as well.
    const block = () =>
      pick([
        "AB CD",
        "AB [[EF]] CD",
        "- AB\n  - CD\n- EF",
        "> AB\n>\n> CD",
        "```\nAB\nCD\n```",
        "| A | B |\n| - | - |\n| C | D |",
        "## AB",
        "---",
      ]);
    const blocks = (most: number) =>
      Array.from({ length: 1 + random(most) }, block).join("\n\n");
    const sections: DraftSection[] = [];
    const parts = Array.from({ length: 2 + random(4) }, (_, i) => {
      if (random(2) === 0) return blocks(2);
      const id = `section${i}`.padEnd(24, "0");
      sections.push(section(id, blocks(3).toLowerCase()));
      return sectionMarker(id);
    });
    loadMarkdown(editor, parts.join("\n\n"), sections);

    const selectAny = () => {
      const { doc } = editor.state;
      const nodes: number[] = [];
      const cells: number[] = [];
      doc.descendants((node, pos) => {
        if (NodeSelection.isSelectable(node)) nodes.push(pos);
        if (node.type.spec.tableRole === "cell") cells.push(pos);
      });
      const near = () => doc.resolve(random(doc.content.size + 1));
      const kind = random(6);
      const table = cells.length > 0 ? doc.resolve(pick(cells)) : null;
      const selection =
        kind === 0 && nodes.length > 0
          ? NodeSelection.create(doc, pick(nodes))
          : kind === 1 && table
            ? new CellSelection(table, doc.resolve(table.start(-1) + 1))
            : TextSelection.between(near(), near());
      editor.view.dispatch(editor.state.tr.setSelection(selection));
    };

    selectAny();
    const action = pick(["cut", "copy", "drag", "drag a copy"]);
    if (action === "cut" || action === "copy") {
      const clipboard = clip(action);
      if (random(4) === 0) clipboard.delete("text/html");
      selectAny();
      paste(clipboard);
    } else {
      dragTo(random(editor.state.doc.content.size + 1), {
        copying: action === "drag a copy",
      });
    }

    const { doc } = editor.state;
    let ordinary = "";
    doc.forEach((node) => {
      if (node.type.name === "restrictedSection") return;
      node.descendants((child) => {
        ordinary += child.text ?? (child.attrs.target as string) ?? "";
      });
    });
    expect(ordinary, `seed ${seed}, ${action}`).not.toMatch(/[a-z]/);
    expect(() => doc.check(), `seed ${seed}, ${action}`).not.toThrow();
  }
}, 60_000);
