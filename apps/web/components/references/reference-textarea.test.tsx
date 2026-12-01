import { useState } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { api } from "@/lib/api";
import { ReferenceTextarea } from "./reference-textarea";
import type { RichTextImages } from "./image-context";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

type Hit = { kind: string; id: string; name: string; detail: string | null };

/**
 * Answers searches with `hits` and resolves every reference target to the
 * record of that name in `known`, or as unresolved.
 */
function serve(hits: Hit[], known: string[] = []) {
  mockedApi.mockImplementation(async (path: string) => {
    if (path.includes("/search?")) return { results: hits };
    const targets = new URLSearchParams(path.split("?")[1]).getAll("target");
    return Object.fromEntries(
      targets.map((t) => [
        t,
        known.includes(t)
          ? {
              status: "resolved",
              target: {
                model: "Entity",
                id: t,
                name: t,
                slug: t.toLowerCase(),
                kind: "CHARACTER",
                itemTypeId: null,
                itemTypeSlug: null,
                itemTypeName: null,
                summary: null,
                imageUrl: null,
              },
            }
          : { status: "unresolved" },
      ]),
    );
  });
}

const KAEL: Hit = {
  kind: "entity",
  id: "1",
  name: "Kael",
  detail: "CHARACTER",
};

// Each test uses its own project so cached reference resolutions do not leak.
let project = 0;

function Harness({
  initial = "",
  onChange,
  ...images
}: { initial?: string; onChange?: (value: string) => void } & RichTextImages) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <ReferenceTextarea
        projectSlug={`reach-${project}`}
        aria-label="Description"
        value={value}
        onValueChange={(next) => {
          onChange?.(next);
          setValue(next);
        }}
        {...images}
      />
      <output data-testid="value">{value}</output>
    </>
  );
}

const valueText = () => screen.getByTestId("value").textContent;

async function editorFor(label = "Description") {
  const box = await screen.findByRole("textbox", { name: label });
  const editor = (box as HTMLElement & { editor?: Editor }).editor;
  if (!editor) throw new Error("The editor has not mounted");
  return { box, editor };
}

/** Types as a user would: each character goes through the editor's input rules. */
function typeInto(editor: Editor, typed: string) {
  act(() => {
    for (const char of typed) {
      const { from, to } = editor.state.selection;
      const view = editor.view;
      const handled = view.someProp("handleTextInput", (f) =>
        f(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
      );
      if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
    }
  });
}

/** Selects the first occurrence of `fragment` in the document. */
function select(editor: Editor, fragment: string) {
  let from = -1;
  editor.state.doc.descendants((node, pos) => {
    if (from === -1 && node.isText && node.text!.includes(fragment)) {
      from = pos + node.text!.indexOf(fragment);
    }
  });
  act(() => {
    editor.commands.setTextSelection({ from, to: from + fragment.length });
  });
}

describe("ReferenceTextarea", () => {
  beforeEach(() => {
    mockedApi.mockReset();
    project++;
  });

  it("shows Markdown as formatted text and reports no change until an edit", async () => {
    serve([], ["Kael"]);
    const onChange = vi.fn();
    render(
      <Harness
        initial={"# Saltmere\n\nHome of [[Kael]]."}
        onChange={onChange}
      />,
    );
    await editorFor();

    expect(
      screen.getByRole("heading", { level: 1, name: "Saltmere" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText("Kael")).toHaveAttribute(
        "data-status",
        "resolved",
      ),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("suggests records after [[ and inserts the chosen one with the keyboard", async () => {
    serve([KAEL, { kind: "lore", id: "2", name: "Kaelic Rite", detail: null }]);
    render(<Harness />);
    const { box, editor } = await editorFor();

    typeInto(editor, "Trained by [[Ka");

    expect(
      await screen.findByRole("option", { name: "Kael, Character" }),
    ).toBeInTheDocument();
    expect(mockedApi).toHaveBeenCalledWith(
      `/projects/reach-${project}/search?q=Ka&types=entity%2Clore%2Ctimeline&limit=8`,
    );
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(valueText()).toBe("Trained by [[Kael]]");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("adds a type prefix when the chosen name is shared", async () => {
    serve([
      { kind: "entity", id: "1", name: "Rook", detail: "CHARACTER" },
      { kind: "entity", id: "2", name: "Rook", detail: "LOCATION" },
    ]);
    render(<Harness />);
    const { box, editor } = await editorFor();

    typeInto(editor, "Meet at [[Ro");
    await screen.findAllByRole("option");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Tab" });

    expect(valueText()).toBe("Meet at [[Location:Rook]]");
  });

  it("turns a typed [[Name|shown text]] into a reference that shows its label", async () => {
    serve([], ["Kael"]);
    render(<Harness />);
    const { editor } = await editorFor();

    typeInto(editor, "Ask [[Kael|the smith]]");

    expect(valueText()).toBe("Ask [[Kael|the smith]]");
    expect(await screen.findByText("the smith")).toHaveAttribute(
      "data-reference-target",
      "Kael",
    );
  });

  it("marks references to names that match nothing", async () => {
    serve([]);
    render(<Harness initial="Ask [[Nobody]]." />);
    await editorFor();

    await waitFor(() =>
      expect(screen.getByText("Nobody")).toHaveAttribute(
        "data-status",
        "unresolved",
      ),
    );
    expect(screen.getByText("Nobody")).toHaveAttribute(
      "title",
      'Nothing in this world is named "Nobody" yet.',
    );
  });

  it("links selected text to a record with Ctrl+K, keeping the text as the label", async () => {
    serve([KAEL]);
    render(<Harness initial="Ask the smith." />);
    const { box, editor } = await editorFor();

    select(editor, "the smith");
    fireEvent.keyDown(box, { key: "k", ctrlKey: true });

    const dialog = await screen.findByRole("dialog", { name: "Link" });
    expect(
      screen.getByRole("tab", { name: "Record in this world" }),
    ).toHaveAttribute("aria-selected", "true");
    const search = screen.getByRole("combobox", { name: "Search records" });
    expect(search).toHaveValue("the smith");
    fireEvent.change(search, { target: { value: "Kae" } });
    fireEvent.mouseDown(
      await screen.findByRole("option", { name: "Kael, Character" }),
    );

    expect(valueText()).toBe("Ask [[Kael|the smith]].");
    expect(dialog).not.toBeInTheDocument();
  });

  it("links to a record without a label when the shown text is its name", async () => {
    serve([KAEL]);
    render(<Harness initial="Ask Kael." />);
    const { box, editor } = await editorFor();

    select(editor, "Kael");
    fireEvent.keyDown(box, { key: "k", ctrlKey: true });
    fireEvent.mouseDown(
      await screen.findByRole("option", { name: "Kael, Character" }),
    );

    expect(valueText()).toBe("Ask [[Kael]].");
  });

  it("links selected text to an external URL", async () => {
    serve([]);
    render(<Harness initial="Read the guide today." />);
    const { box, editor } = await editorFor();

    select(editor, "the guide");
    fireEvent.keyDown(box, { key: "k", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Link" });
    fireEvent.click(within(dialog).getByRole("tab", { name: "External URL" }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "URL" }), {
      target: { value: "example.com/guide" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Link" }));

    expect(valueText()).toBe(
      "Read [the guide](https://example.com/guide) today.",
    );
  });

  it("removes a reference, leaving its shown text", async () => {
    serve([], ["Kael"]);
    render(<Harness initial="Ask [[Kael|the smith]] now." />);
    const { box, editor } = await editorFor();

    act(() => {
      editor.commands.setNodeSelection(5);
    });
    fireEvent.keyDown(box, { key: "k", ctrlKey: true });
    fireEvent.click(await screen.findByRole("button", { name: "Remove link" }));

    expect(valueText()).toBe("Ask the smith now.");
  });

  it("edits the Markdown source and shows the result when switching back", async () => {
    serve([]);
    render(<Harness initial="Plain *text*." />);
    await editorFor();

    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    const source = screen.getByRole("combobox", { name: "Description" });
    expect(source).toHaveValue("Plain *text*.");
    fireEvent.change(source, { target: { value: "## Changed" } });
    expect(valueText()).toBe("## Changed");

    fireEvent.click(screen.getByRole("button", { name: "Markdown" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: "Changed" }),
    ).toBeInTheDocument();
    expect(valueText()).toBe("## Changed");
  });

  it("offers no image button when the page cannot upload images", async () => {
    serve([]);
    render(<Harness />);
    await editorFor();

    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Image" })).toBeNull();
  });

  it("uploads a chosen image and writes it as image:<id> with an editable caption", async () => {
    serve([]);
    const onUploadImage = vi.fn(async () => ({ id: "img1" }));
    const { container } = render(
      <Harness
        onUploadImage={onUploadImage}
        resolveImageSrc={(id) => `/files/${id}`}
      />,
    );
    await editorFor();

    const file = new File(["png"], "harbour.png", { type: "image/png" });
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    expect(onUploadImage).toHaveBeenCalledWith(file);
    expect(valueText()).toBe("![](image:img1)");
    // An image without a caption has empty alt text, so it has no img role.
    await waitFor(() =>
      expect(container.querySelector(".rich-text-figure img")).toHaveAttribute(
        "src",
        "/files/img1",
      ),
    );

    fireEvent.change(screen.getByRole("textbox", { name: "Image caption" }), {
      target: { value: "The harbour" },
    });
    expect(valueText()).toBe("![The harbour](image:img1)");
  });

  it("reports an upload that fails and leaves the text unchanged", async () => {
    serve([]);
    const onUploadImage = vi.fn(async () => {
      throw new Error("File too large");
    });
    const { container } = render(
      <Harness initial="Before" onUploadImage={onUploadImage} />,
    );
    await editorFor();

    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    await act(async () => {
      fireEvent.change(input, {
        target: { files: [new File(["x"], "big.png", { type: "image/png" })] },
      });
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "big.png could not be uploaded: File too large",
    );
    expect(valueText()).toBe("Before");
  });
});
