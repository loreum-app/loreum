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
import type { ItemTypeWithCount } from "@loreum/types";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const mockedApi = vi.mocked(api);

type Hit = {
  kind: string;
  id: string;
  name: string;
  detail: string | null;
  itemType?: {
    slug: string;
    name: string;
    icon: string | null;
    color: string | null;
  } | null;
  excerpt?: string | null;
};

/**
 * Answers searches with `hits` (or with what `hits` returns for the search
 * parameters) and resolves every reference target to the record of that
 * name in `known`, or as unresolved.
 */
function serve(
  hits: Hit[] | ((params: URLSearchParams) => Hit[]),
  known: string[] = [],
) {
  mockedApi.mockImplementation(async (path: string) => {
    if (path.includes("/search?")) {
      const params = new URLSearchParams(path.split("?")[1]);
      return { results: typeof hits === "function" ? hits(params) : hits };
    }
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

/**
 * Types, then runs the record search's debounce timer at once. The menu
 * searches 120 ms after the last keystroke; with real timers, a findByRole
 * had to cover that timer, the request, and the menu's render within one
 * second, which a busy worker can outlast. Only setTimeout is faked, so the
 * editor's and the menu's other scheduling stays real.
 */
async function typeAndSearch(editor: Editor, typed: string) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    typeInto(editor, typed);
    await act(() => vi.runOnlyPendingTimersAsync());
  } finally {
    vi.useRealTimers();
  }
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

    await typeAndSearch(editor, "Trained by [[Ka");

    expect(
      screen.getByRole("option", { name: "Kael, Character" }),
    ).toBeInTheDocument();
    expect(mockedApi).toHaveBeenCalledWith(
      `/projects/reach-${project}/search?q=Ka&types=entity%2Clore%2Ctimeline&limit=20`,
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
    fireEvent.keyDown(box, { key: "Enter" });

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

describe("ReferenceTextarea link menu", () => {
  beforeEach(() => {
    mockedApi.mockReset();
    project++;
  });

  const SPELLS = {
    slug: "spells",
    name: "Spells",
    icon: "sparkles",
    color: "#7c3aed",
  };
  const SERA: Hit = {
    kind: "entity",
    id: "1",
    name: "Sera Mournwood",
    detail: "CHARACTER",
    itemType: null,
    excerpt: "A **tidewalker** who maps [[The Drowned Coast]].",
  };
  const COAST: Hit = {
    kind: "entity",
    id: "2",
    name: "The Drowned Coast",
    detail: "LOCATION",
    itemType: null,
    excerpt: null,
  };
  const WARD: Hit = {
    kind: "entity",
    id: "3",
    name: "Tide Ward",
    detail: "ITEM",
    itemType: SPELLS,
    excerpt: null,
  };
  const EXODUS: Hit = {
    kind: "timeline",
    id: "4",
    name: "Tidewalker exodus",
    detail: "112 · major",
    excerpt: null,
  };

  /** The query string of every search so far. */
  const searches = () =>
    mockedApi.mock.calls
      .map(([path]) => String(path))
      .filter((path) => path.includes("/search?"))
      .map((path) => path.split("?")[1]);

  const pressedChips = () =>
    within(screen.getByRole("toolbar", { name: "Filter by type" }))
      .getAllByRole("button")
      .filter((chip) => chip.getAttribute("aria-pressed") === "true")
      .map((chip) => chip.textContent);

  it("opens on [[ with a search field and lists records grouped by type", async () => {
    serve([EXODUS, COAST, SERA, WARD]);
    render(<Harness />);
    const { editor } = await editorFor();

    typeInto(editor, "See [[");

    const listbox = await screen.findByRole("listbox", { name: "Records" });
    expect(
      screen.getByRole("combobox", { name: "Search records" }),
    ).toHaveValue("");
    expect(searches()).toEqual(["q=&types=entity%2Clore%2Ctimeline&limit=20"]);
    expect(
      within(listbox)
        .getAllByRole("group")
        .map((group) => ({
          type: group.getAttribute("aria-label") ?? accessibleGroupName(group),
          options: within(group)
            .getAllByRole("option")
            .map((option) => option.getAttribute("aria-label")),
        })),
    ).toEqual([
      { type: "Character", options: ["Sera Mournwood, Character"] },
      { type: "Location", options: ["The Drowned Coast, Location"] },
      { type: "Spells", options: ["Tide Ward, Spells"] },
      { type: "Event", options: ["Tidewalker exodus, Event"] },
    ]);
    // The summary shows as plain words under the full name.
    expect(
      screen.getByRole("option", { name: "Sera Mournwood, Character" }),
    ).toHaveAccessibleDescription("A tidewalker who maps The Drowned Coast.");
    expect(
      screen.getByRole("option", { name: "Tidewalker exodus, Event" }),
    ).toHaveAccessibleDescription("112 · major");
  });

  it("keeps the search field and the text after [[ in step", async () => {
    serve([SERA]);
    render(<Harness />);
    const { editor } = await editorFor();

    typeInto(editor, "See [[Se");
    const search = await screen.findByRole("combobox", {
      name: "Search records",
    });
    expect(search).toHaveValue("Se");

    fireEvent.change(search, { target: { value: "Sera M" } });

    expect(editor.state.doc.textContent).toBe("See [[Sera M");
    expect(search).toHaveValue("Sera M");
    await waitFor(() =>
      expect(searches()).toContain(
        "q=Sera%20M&types=entity%2Clore%2Ctimeline&limit=20",
      ),
    );
  });

  it("switches the type filter with Tab and Shift+Tab and searches only that type", async () => {
    serve((params) =>
      params.get("entityType") === "LOCATION" ? [COAST] : [SERA, COAST],
    );
    render(<Harness />);
    const { box, editor } = await editorFor();
    typeInto(editor, "[[");
    await screen.findByRole("listbox");
    expect(pressedChips()).toEqual(["All"]);

    fireEvent.keyDown(box, { key: "Tab" });
    fireEvent.keyDown(box, { key: "Tab" });

    expect(pressedChips()).toEqual(["Location"]);
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("option")
          .map((option) => option.getAttribute("aria-label")),
      ).toEqual(["The Drowned Coast, Location"]),
    );
    expect(searches()).toContain(
      "q=&types=entity&entityType=LOCATION&limit=20",
    );

    fireEvent.keyDown(box, { key: "Tab", shiftKey: true });
    expect(pressedChips()).toEqual(["Character"]);
    fireEvent.keyDown(box, { key: "Tab", shiftKey: true });
    fireEvent.keyDown(box, { key: "Tab", shiftKey: true });
    // Shift+Tab from All wraps around to the last type.
    expect(pressedChips()).toEqual(["Lore"]);
    expect(editor.state.doc.textContent).toBe("[[");
  });

  it("offers the world's custom types as filters between Item and Event", async () => {
    serve((params) => (params.get("itemType") === "spells" ? [WARD] : []));
    const spells: ItemTypeWithCount = {
      id: "t1",
      projectId: "p1",
      name: "Spells",
      slug: "spells",
      description: null,
      icon: "sparkles",
      color: "#7c3aed",
      fieldSchema: [],
      showSheetOnWiki: true,
      actsAsCharacter: false,
      readyMade: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      _count: { items: 1 },
    };
    render(
      <CustomTypesValueProvider
        value={{
          types: [spells],
          error: null,
          reload: () => {},
          upsert: () => {},
          remove: () => {},
        }}
      >
        <Harness />
      </CustomTypesValueProvider>,
    );
    const { editor } = await editorFor();
    typeInto(editor, "Cast [[Ti");
    const toolbar = await screen.findByRole("toolbar", {
      name: "Filter by type",
    });

    expect(
      within(toolbar)
        .getAllByRole("button")
        .map((chip) => chip.textContent),
    ).toEqual([
      "All",
      "Character",
      "Location",
      "Organization",
      "Item",
      "Spells",
      "Event",
      "Lore",
    ]);

    fireEvent.click(within(toolbar).getByRole("button", { name: "Spells" }));
    fireEvent.mouseDown(
      await screen.findByRole("option", { name: "Tide Ward, Spells" }),
    );

    expect(searches()).toContain("q=Ti&types=entity&itemType=spells&limit=20");
    expect(valueText()).toBe("Cast [[Spells:Tide Ward]]");
  });

  it("names the type in the reference when the record was picked under a type filter", async () => {
    serve([SERA]);
    render(<Harness />);
    const { box, editor } = await editorFor();
    typeInto(editor, "Ask [[Se");
    await screen.findByRole("option", { name: "Sera Mournwood, Character" });

    fireEvent.keyDown(box, { key: "Tab" });
    await waitFor(() =>
      expect(searches()).toContain(
        "q=Se&types=entity&entityType=CHARACTER&limit=20",
      ),
    );
    await screen.findByRole("option", { name: "Sera Mournwood, Character" });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(valueText()).toBe("Ask [[Character:Sera Mournwood]]");
  });

  it("closes on Escape and leaves the typed text alone", async () => {
    serve([SERA]);
    render(<Harness />);
    const { box, editor } = await editorFor();
    typeInto(editor, "Ask [[Se");
    await screen.findByRole("dialog", { name: "Link to a record" });

    fireEvent.keyDown(box, { key: "Escape" });

    expect(
      screen.queryByRole("dialog", { name: "Link to a record" }),
    ).toBeNull();
    expect(editor.state.doc.textContent).toBe("Ask [[Se");
  });

  it("moves and chooses with the keyboard from the menu's search field", async () => {
    serve([SERA, COAST]);
    render(<Harness />);
    const { editor } = await editorFor();
    typeInto(editor, "Visit [[");
    const search = await screen.findByRole("combobox", {
      name: "Search records",
    });
    await screen.findAllByRole("option");

    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(search).toHaveAttribute(
      "aria-activedescendant",
      screen.getByRole("option", { name: "The Drowned Coast, Location" }).id,
    );
    fireEvent.keyDown(search, { key: "Enter" });

    expect(valueText()).toBe("Visit [[The Drowned Coast]]");
  });

  it("filters the Ctrl+K dialog's results with the same type chips", async () => {
    serve((params) =>
      params.get("entityType") === "LOCATION" ? [COAST] : [SERA, COAST],
    );
    render(<Harness initial="Go to the coast." />);
    const { box, editor } = await editorFor();
    select(editor, "the coast");
    fireEvent.keyDown(box, { key: "k", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Link" });

    fireEvent.keyDown(within(dialog).getByRole("button", { name: "All" }), {
      key: "ArrowRight",
    });
    fireEvent.keyDown(
      within(dialog).getByRole("button", { name: "Character" }),
      { key: "ArrowRight" },
    );
    expect(
      within(dialog).getByRole("button", { name: "Location" }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.mouseDown(
      await within(dialog).findByRole("option", {
        name: "The Drowned Coast, Location",
      }),
    );

    expect(valueText()).toBe("Go to [[Location:The Drowned Coast|the coast]].");
  });
});

/** A group's name from the element that labels it. */
function accessibleGroupName(group: HTMLElement): string | null {
  const id = group.getAttribute("aria-labelledby");
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
}
