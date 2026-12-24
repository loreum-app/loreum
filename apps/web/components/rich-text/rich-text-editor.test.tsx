import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { api } from "@/lib/api";
import { sectionMarker } from "@loreum/rich-text/section-markers";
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
