import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldDefinition, Project, WorldKind } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { CustomTypesValueProvider } from "@/lib/custom-types-context";
import { ProjectProvider } from "@/lib/project-context";
import { SheetDesigner } from "./sheet-designer";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(),
}));

const noTypes = {
  types: [],
  error: null,
  reload: () => {},
  upsert: () => {},
  remove: () => {},
};

function world(
  readOnlySince: string | null,
  kind: WorldKind = "STORY",
): Project {
  return {
    id: "project-1",
    name: "Reach",
    slug: "reach",
    description: null,
    visibility: "PRIVATE",
    theme: "loreum",
    ownerId: "user-1",
    usePronouns: false,
    kind,
    playersSeePartySheets: true,
    playersSeeNpcSheets: false,
    playersSeeStoryboard: false,
    creditKind: "NONE",
    creditName: null,
    creditUrl: null,
    grandfathered: false,
    readOnlySince,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

/** A Protoss unit's sheet, from the StarCraft worked example. */
const UNIT: FieldDefinition[] = [
  { key: "role", label: "Role", type: "text" },
  {
    key: "shields",
    label: "Shields",
    type: "pool",
    placement: "sheet",
    section: "Defense",
  },
  {
    key: "armor",
    label: "Armor",
    type: "number",
    placement: "sheet",
    section: "Defense",
  },
  {
    key: "attacks",
    label: "Attacks",
    type: "table",
    placement: "sheet",
    section: "Offense",
    columns: [
      { key: "name", label: "Name", type: "text" },
      { key: "damage", label: "Damage", type: "number" },
      { key: "hits", label: "Hits", type: "number" },
      {
        key: "cooldown",
        label: "Cooldown",
        type: "number",
        unit: "s",
        decimals: 2,
      },
      {
        key: "dps",
        label: "DPS",
        type: "calculated",
        formula: "damage * hits / cooldown",
        decimals: 1,
      },
    ],
  },
];

const ZEALOT_VALUES = {
  role: "Melee",
  shields: { current: 50, max: 50 },
  armor: 1,
  attacks: [
    {
      id: "r8k2",
      cells: { name: "Psi blades", damage: 8, hits: 2, cooldown: 0.86 },
    },
  ],
};

function serve(
  schema: FieldDefinition[],
  records: "zealot" | "none" = "zealot",
  {
    showSheetOnWiki = true,
    questsOn = true,
  }: { showSheetOnWiki?: boolean; questsOn?: boolean } = {},
) {
  vi.mocked(api).mockImplementation((async (
    path: string,
    init?: RequestInit,
  ) => {
    if (init?.method === "PUT") return {};
    if (path.endsWith("/kinds")) return [];
    if (path === "/projects/reach/entity-schemas/CHARACTER/wiki") {
      return { showSheetOnWiki };
    }
    if (path === "/projects/reach/entity-schemas/CHARACTER") return schema;
    if (path.startsWith("/projects/reach/entity-schemas/")) return [];
    if (path === "/projects/reach/quests") {
      if (!questsOn) throw new ApiError(404, null, "Not found");
      return [{ id: "q1", name: "The Relay", slug: "the-relay" }];
    }
    if (path === "/projects/reach/entities") {
      return records === "zealot"
        ? [
            {
              id: "e1",
              name: "Zealot",
              slug: "zealot",
              type: "CHARACTER",
              kind: null,
            },
          ]
        : [];
    }
    if (path === "/projects/reach/entities/zealot") {
      return {
        id: "e1",
        name: "Zealot",
        slug: "zealot",
        type: "CHARACTER",
        kind: null,
        character: { customFields: ZEALOT_VALUES },
        calculated: {},
      };
    }
    throw new Error(`Unexpected request ${path}`);
  }) as typeof api);
}

async function renderDesigner({
  readOnly = false,
  kind,
}: { readOnly?: boolean; kind?: WorldKind } = {}) {
  render(
    <ProjectProvider
      value={{
        project: world(readOnly ? "2026-12-01T00:00:00.000Z" : null, kind),
        setProject: () => {},
      }}
    >
      <CustomTypesValueProvider value={noTypes}>
        <SheetDesigner
          projectSlug="reach"
          target={{ kind: "builtIn", entityType: "CHARACTER" }}
          typeName="Characters"
          backHref="/projects/reach/entities/characters"
        />
      </CustomTypesValueProvider>
    </ProjectProvider>,
  );
  await screen.findByRole("heading", { name: "Characters › Fields and sheet" });
}

/** The field schema the designer sent with its PUT. */
function savedSchema(): FieldDefinition[] {
  const put = vi
    .mocked(api)
    .mock.calls.find(([, init]) => init?.method === "PUT");
  return JSON.parse(String(put?.[1]?.body)).fieldSchema;
}

function puts() {
  return vi.mocked(api).mock.calls.filter(([, init]) => init?.method === "PUT");
}

/** Opens a select and picks one of its options. */
async function choose(trigger: HTMLElement, option: string) {
  fireEvent.click(trigger);
  await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "true"));
  const listbox = document.getElementById(
    trigger.getAttribute("aria-controls")!,
  )!;
  const item = within(listbox).getByRole("option", {
    name: new RegExp(`^${option}`),
  });
  fireEvent.pointerDown(item);
  fireEvent.click(item);
  await waitFor(() => expect(trigger).toHaveTextContent(option));
}

function selectField(name: string) {
  fireEvent.click(
    // The button's name is the field's name followed by its type.
    screen.getByRole("button", { name: new RegExp(`^${name}[A-Z]`) }),
  );
}

beforeAll(() => {
  // Wide screen: the list, settings, and preview side by side.
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  vi.mocked(api).mockReset();
});

describe("a field that links to quests", () => {
  const VOW: FieldDefinition[] = [
    { key: "vow", label: "Vow", type: "entity_ref" },
  ];

  /** The types and lists the selected field's "Links to" offers. */
  async function offered() {
    const trigger = screen.getByRole("combobox", { name: "Links to" });
    fireEvent.click(trigger);
    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "true"),
    );
    const listbox = document.getElementById(
      trigger.getAttribute("aria-controls")!,
    )!;
    return within(listbox)
      .getAllByRole("option")
      .map((option) => option.textContent);
  }

  it("can be made in a tabletop world", async () => {
    serve(VOW);
    await renderDesigner({ kind: "TABLETOP" });
    await waitFor(() =>
      expect(vi.mocked(api)).toHaveBeenCalledWith("/projects/reach/quests"),
    );

    await choose(screen.getByRole("combobox", { name: "Links to" }), "Quests");
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));

    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(savedSchema()).toEqual([{ ...VOW[0], entityTypeId: "QUEST" }]);
  });

  it.each([
    ["a story", "STORY", true],
    ["a world whose server has quests turned off", "TABLETOP", false],
  ] as const)("isn't offered in %s", async (_, kind, questsOn) => {
    serve(VOW, "zealot", { questsOn });
    await renderDesigner({ kind });

    expect(await offered()).toEqual([
      "Any record",
      "Characters",
      "Locations",
      "Organizations",
    ]);
  });

  it("still reads as linking to quests after the world became a story", async () => {
    serve([{ ...VOW[0]!, entityTypeId: "QUEST" }]);
    await renderDesigner();

    expect(
      screen.getByRole("combobox", { name: "Links to" }),
    ).toHaveTextContent("Quests");
  });
});

describe("SheetDesigner field list", () => {
  it("lists fields grouped as the record page shows them, with what each is", async () => {
    serve(UNIT);
    await renderDesigner();

    const groups = screen
      .getAllByRole("region")
      .filter((r) =>
        /^(Summary|Sheet)/.test(r.getAttribute("aria-label") ?? ""),
      )
      .map((group) => [
        group.getAttribute("aria-label"),
        within(group)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ]);
    expect(groups).toEqual([
      ["Summary", ["RoleText"]],
      ["Sheet › Defense", ["ShieldsPool · bar", "ArmorNumber"]],
      ["Sheet › Offense", ["AttacksTable · 5 columns"]],
    ]);
  });

  it("saves the public wiki switch with the fields", async () => {
    serve(UNIT);
    await renderDesigner();
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    fireEvent.click(
      screen.getByRole("switch", { name: "Show the sheet on the public wiki" }),
    );
    fireEvent.click(save);

    await waitFor(() => expect(puts()).toHaveLength(1));
    const body = JSON.parse(String(puts()[0]![1]!.body));
    expect(body.showSheetOnWiki).toBe(false);
    expect(body.fieldSchema).toEqual(UNIT);
  });

  it("shows the stored switch, off for a type whose sheet the wiki hides", async () => {
    serve(UNIT, "zealot", { showSheetOnWiki: false });
    await renderDesigner();

    expect(
      screen.getByRole("switch", { name: "Show the sheet on the public wiki" }),
    ).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("moves a field within its section and saves the new order", async () => {
    serve(UNIT);
    await renderDesigner();

    selectField("Armor");
    fireEvent.click(screen.getByRole("button", { name: "Move up" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(savedSchema().map((f) => f.key)).toEqual([
      "role",
      "armor",
      "shields",
      "attacks",
    ]);
  });

  it("opens a new field in the settings, named there, and says only that it needs a name", async () => {
    serve(UNIT);
    await renderDesigner();
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    const settings = screen.getByRole("region", { name: "Editing New field" });
    expect(within(settings).getByLabelText("Name")).toHaveFocus();
    expect(
      within(screen.getByRole("region", { name: "Problems" }))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Every field needs a name."]);
  });

  it("undoes one change at a time, and can discard them all", async () => {
    serve(UNIT);
    await renderDesigner();
    const button = (name: string) => screen.getByRole("button", { name });
    fireEvent.click(screen.getByRole("button", { name: /^Shields/ }));
    fireEvent.click(button("Move down"));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Shield strength" },
    });
    expect(
      screen.getByText("Unsaved: 1 field edited, 1 moved"),
    ).toBeInTheDocument();

    fireEvent.click(button("Undo"));
    expect(screen.getByText("Unsaved: 1 field moved")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("Shields");

    fireEvent.click(button("Discard changes"));
    expect(screen.queryByText(/^Unsaved/)).not.toBeInTheDocument();
    expect(button("Save")).toBeDisabled();

    fireEvent.click(button("Undo"));
    expect(screen.getByText("Unsaved: 1 field moved")).toBeInTheDocument();
    expect(puts()).toEqual([]);
  });

  describe("dragging from the keyboard", () => {
    /** Lays the list out as a column: 30px per heading, row, and drop area. */
    beforeEach(() => {
      vi.spyOn(
        HTMLElement.prototype,
        "getBoundingClientRect",
      ).mockImplementation(function (this: HTMLElement) {
        const lines = [
          ...document.querySelectorAll(
            "section h3, section li, section h3 + p",
          ),
        ];
        const own = lines.filter((line) => this.contains(line));
        const first = Math.max(lines.indexOf(own[0] ?? this), 0);
        return new DOMRect(0, first * 30, 300, Math.max(own.length, 1) * 30);
      });
      return () => vi.restoreAllMocks();
    });

    /** Picks the field up, presses each key in turn, and lets dnd-kit react. */
    async function drag(field: string, keys: string[]) {
      const handle = screen.getByRole("button", { name: `Reorder ${field}` });
      handle.focus();
      for (const code of ["Space", ...keys]) {
        await act(async () => {
          fireEvent.keyDown(document.activeElement ?? document, { code });
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      }
    }

    const listed = () =>
      within(
        screen.getByRole("heading", { name: "Fields" }).parentElement!
          .parentElement!,
      )
        .getAllByRole("region")
        .map((group) => [
          group.getAttribute("aria-label"),
          within(group)
            .queryAllByRole("button", { name: /^Reorder / })
            .map((b) => b.getAttribute("aria-label")!.slice("Reorder ".length)),
        ]);

    it("moves a field below the next one in its section", async () => {
      serve(UNIT);
      await renderDesigner();
      await drag("Shields", ["ArrowDown", "Space"]);
      expect(listed()).toEqual([
        ["Summary", ["Role"]],
        ["Sheet › Defense", ["Armor", "Shields"]],
        ["Sheet › Offense", ["Attacks"]],
      ]);
    });

    it("moves a field into another section", async () => {
      serve(UNIT);
      await renderDesigner();
      await drag("Armor", ["ArrowDown", "Space"]);
      expect(listed()).toEqual([
        ["Summary", ["Role"]],
        ["Sheet › Defense", ["Shields"]],
        ["Sheet › Offense", ["Attacks", "Armor"]],
      ]);
    });

    it("keeps a section the dragged field left empty as a place to drop it", async () => {
      serve(UNIT);
      await renderDesigner();
      await drag("Role", ["ArrowDown"]);
      expect(listed()).toEqual([
        ["Summary", []],
        ["Sheet › Defense", ["Role", "Shields", "Armor"]],
        ["Sheet › Offense", ["Attacks"]],
      ]);
      expect(
        screen.getByText("Drag a field here to show it in Summary"),
      ).toBeInTheDocument();
    });

    it("puts the field back when the drag is cancelled", async () => {
      serve(UNIT);
      await renderDesigner();
      await drag("Armor", ["ArrowDown", "Escape"]);
      expect(listed()).toEqual([
        ["Summary", ["Role"]],
        ["Sheet › Defense", ["Shields", "Armor"]],
        ["Sheet › Offense", ["Attacks"]],
      ]);
    });
  });

  it("edits a select field's options one per input and saves them in order", async () => {
    serve([
      {
        key: "armor",
        label: "Armor",
        type: "select",
        options: ["Light", "Heavy"],
      },
    ]);
    await renderDesigner();

    const first = screen.getByRole("textbox", { name: "Option 1 of Armor" });
    fireEvent.keyDown(first, { key: "Enter" });
    const added = screen.getByRole("textbox", { name: "Option 2 of Armor" });
    expect(added).toHaveFocus();
    fireEvent.change(added, { target: { value: "Medium" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Remove option Heavy" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        {
          key: "armor",
          label: "Armor",
          type: "select",
          options: ["Light", "Medium"],
        },
      ]),
    );
  });

  it("drops the 0.12 ability score option from a field restored by undo when it is saved", async () => {
    serve([
      {
        key: "might",
        label: "Might",
        type: "number",
        abilityModifier: true,
        signed: true,
      },
    ]);
    await renderDesigner();

    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "Raw strength" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(savedSchema()).toEqual([
        {
          key: "might",
          label: "Might",
          type: "number",
          description: "Raw strength",
        },
      ]),
    );
  });
});

describe("SheetDesigner field types", () => {
  it("builds a pool with a calculated maximum and a score box with a calculated note", async () => {
    serve([], "none");
    await renderDesigner();

    // Strength, a score box.
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Strength" },
    });
    await choose(screen.getByRole("combobox", { name: "Type" }), "Number");
    fireEvent.click(screen.getByRole("radio", { name: "A large score box" }));

    // Its modifier, calculated.
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Strength modifier" },
    });
    await choose(screen.getByRole("combobox", { name: "Type" }), "Calculated");
    fireEvent.change(screen.getByRole("textbox", { name: "Formula" }), {
      target: { value: "floor((strength - 10) / 2)" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Signed" }));

    // Hit points, a pool whose maximum is calculated.
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Hit points" },
    });
    await choose(screen.getByRole("combobox", { name: "Type" }), "Pool");
    fireEvent.click(screen.getByRole("radio", { name: "Tick boxes" }));
    fireEvent.click(screen.getByRole("radio", { name: "Calculated" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Formula for the maximum" }),
      { target: { value: "strength * 2" } },
    );

    // Back to Strength to show the modifier in its box.
    selectField("Strength");
    await choose(
      screen.getByRole("combobox", { name: "Second line in the box" }),
      "Strength modifier",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(savedSchema()).toEqual([
      {
        key: "strength",
        label: "Strength",
        type: "number",
        display: "box",
        boxNote: "strength_modifier",
        placement: "sheet",
      },
      {
        key: "strength_modifier",
        label: "Strength modifier",
        type: "calculated",
        format: "signed",
        formula: "floor((strength - 10) / 2)",
        placement: "sheet",
      },
      {
        key: "hit_points",
        label: "Hit points",
        type: "pool",
        poolStyle: "pips",
        maxFormula: "strength * 2",
        placement: "sheet",
      },
    ]);
  });

  it("builds a table with a calculated column and saves it on the sheet", async () => {
    serve([], "none");
    await renderDesigner();

    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Attacks" },
    });
    await choose(screen.getByRole("combobox", { name: "Type" }), "Table");
    fireEvent.change(screen.getByRole("textbox", { name: "Column name" }), {
      target: { value: "Damage" },
    });
    await choose(
      screen.getByRole("combobox", { name: "Column type" }),
      "Number",
    );
    fireEvent.click(screen.getByRole("button", { name: "Add column" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Column name" }), {
      target: { value: "Doubled" },
    });
    await choose(
      screen.getByRole("combobox", { name: "Column type" }),
      "Calculated",
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Formula" }), {
      target: { value: "damage * 2" },
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Decimals" }), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(savedSchema()).toEqual([
      {
        key: "attacks",
        label: "Attacks",
        type: "table",
        columns: [
          { key: "damage", label: "Damage", type: "number" },
          {
            key: "doubled",
            label: "Doubled",
            type: "calculated",
            decimals: 1,
            formula: "damage * 2",
          },
        ],
        placement: "sheet",
      },
    ]);
  });
});

describe("SheetDesigner formula editor", () => {
  async function openDps() {
    serve(UNIT);
    await renderDesigner();
    selectField("Attacks");
    fireEvent.click(screen.getByRole("button", { name: /^DPS/ }));
    return screen.getByRole("textbox", { name: "Formula" });
  }

  it("shows the formula in words and its live result for the previewed record", async () => {
    await openDps();

    expect(
      await screen.findByText("Reads: Damage × Hits ÷ Cooldown"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Zealot › Psi blades: 18.6"),
    ).toBeInTheDocument();
  });

  it("updates the result as the formula changes", async () => {
    const formula = await openDps();
    await screen.findByText("Zealot › Psi blades: 18.6");

    fireEvent.change(formula, { target: { value: "damage * hits" } });

    expect(screen.getByText("Zealot › Psi blades: 16.0")).toBeInTheDocument();
  });

  it("names an unknown field as the author types and blocks Save", async () => {
    const formula = await openDps();

    fireEvent.change(formula, {
      target: { value: "damage * hits / cooldwn" },
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unknown field: cooldwn. Did you mean Cooldown?",
    );
    expect(
      within(screen.getByRole("region", { name: "Problems" })).getByRole(
        "button",
      ),
    ).toHaveTextContent(
      "Attacks › DPS: Unknown field: cooldwn. Did you mean Cooldown?",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(puts()).toEqual([]);
  });

  it("names a loop between formulas by label", async () => {
    serve([
      {
        key: "dps",
        label: "DPS",
        type: "calculated",
        formula: "attack_speed * 2",
      },
      {
        key: "attack_speed",
        label: "Attack speed",
        type: "calculated",
        formula: "dps / 2",
      },
    ]);
    await renderDesigner();

    expect(
      within(screen.getByRole("region", { name: "Problems" })).getByText(
        "DPS: DPS uses Attack speed, which uses DPS.",
      ),
    ).toBeInTheDocument();
  });

  it("inserts a field at the cursor from its button", async () => {
    const formula = (await openDps()) as HTMLTextAreaElement;
    fireEvent.change(formula, { target: { value: "damage * " } });
    formula.setSelectionRange(9, 9);

    fireEvent.click(screen.getByRole("button", { name: "Insert Hits" }));

    expect(formula).toHaveValue("damage * hits");
  });

  /** What the Insert row offers, in order. */
  function insertButtons(): (string | null)[] {
    return screen
      .getAllByRole("button", { name: /^Insert / })
      .map((button) => button.textContent);
  }

  it("shows the table's own columns first, and the few other fields after them", async () => {
    await openDps();

    expect(insertButtons()).toEqual([
      "Name",
      "Damage",
      "Hits",
      "Cooldown",
      "Shields",
      "Shields maximum",
      "Armor",
      "Role",
    ]);
  });

  it("keeps only the table's own columns as buttons on a large sheet, and finds the rest by search", async () => {
    const traits = Array.from({ length: 10 }, (_, i) => ({
      key: `trait_${i + 1}`,
      label: `Trait ${i + 1}`,
      type: "text" as const,
    }));
    serve([...traits, ...UNIT]);
    await renderDesigner();
    selectField("Attacks");
    fireEvent.click(screen.getByRole("button", { name: /^DPS/ }));
    const formula = screen.getByRole<HTMLTextAreaElement>("textbox", {
      name: "Formula",
    });
    fireEvent.change(formula, { target: { value: "damage * " } });
    formula.setSelectionRange(9, 9);

    expect(insertButtons()).toEqual(["Name", "Damage", "Hits", "Cooldown"]);

    fireEvent.click(screen.getByRole("button", { name: "Other fields" }));
    const search = await screen.findByRole("textbox", {
      name: "Search fields...",
    });
    fireEvent.change(search, { target: { value: "arm" } });
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: /^Armor/,
      }),
    );

    expect(formula).toHaveValue("damage * armor");
  });
});

describe("SheetDesigner preview", () => {
  it("previews the sheet with the record's values and the drafted formulas", async () => {
    serve(UNIT);
    await renderDesigner();

    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));

    const sheet = await screen.findByRole("region", { name: "Sheet preview" });
    await waitFor(() =>
      expect(
        within(sheet).getByRole("meter", { name: "Shields" }),
      ).toHaveAttribute("aria-valuetext", "50 / 50"),
    );
    const row = within(
      within(sheet).getByRole("table", { name: "Attacks" }),
    ).getAllByRole("row")[1]!;
    expect([...row.querySelectorAll("td")].map((c) => c.textContent)).toEqual([
      "Psi blades",
      "8",
      "2",
      "0.86 s",
      "18.6",
    ]);
  });

  it("previews sample values when the type has no records", async () => {
    serve(UNIT, "none");
    await renderDesigner();

    fireEvent.click(screen.getByRole("tab", { name: "Preview" }));

    expect(screen.getByRole("combobox", { name: "Preview as" })).toHaveValue(
      "__sample__",
    );
    expect(
      within(screen.getByRole("region", { name: "Sheet preview" })).getByRole(
        "meter",
        { name: "Shields" },
      ),
    ).toHaveAttribute("aria-valuetext", "7 / 10");
  });
});

describe("SheetDesigner in a read-only world", () => {
  it("offers no Save, adding, or changing", async () => {
    serve(UNIT);
    await renderDesigner({ readOnly: true });

    expect(
      screen.getByText("This world is read-only, so its fields can't change."),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add field" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toBeDisabled();
  });
});
