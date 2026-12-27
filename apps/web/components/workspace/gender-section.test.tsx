import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ApiError } from "@/lib/api";
import { LiveParts } from "@/lib/live/live-page";
import { GenderSection, type GenderSectionEntity } from "./gender-section";

/**
 * Luke is the target of two relationships whose labels on his side are words
 * for a male character, and the source of one the author wrote by hand.
 */
const luke: GenderSectionEntity = {
  id: "luke",
  name: "Luke Skywalker",
  character: { gender: "Male", pronouns: null },
  sourceRelationships: [
    {
      id: "r3",
      sourceEntityId: "luke",
      targetEntityId: "han",
      label: "Friend of",
      targetLabel: "Friend of",
      targetEntity: { name: "Han Solo" },
    },
  ],
  targetRelationships: [
    {
      id: "r1",
      sourceEntityId: "anakin",
      targetEntityId: "luke",
      label: "Father of",
      targetLabel: "Son of",
      sourceEntity: { name: "Anakin Skywalker" },
    },
    {
      id: "r2",
      sourceEntityId: "leia",
      targetEntityId: "luke",
      label: "Sister of",
      targetLabel: "Brother of",
      sourceEntity: { name: "Leia Organa" },
    },
  ],
};

const DRAFT_KEY = "galaxy/luke/gender";

type SaveBody = Parameters<
  React.ComponentProps<typeof GenderSection>["onSave"]
>[0];

function renderSection({
  entity = luke,
  usePronouns = false,
  onSave = vi.fn<(body: SaveBody) => Promise<void>>(async () => {}),
  reload = vi.fn(async () => entity),
}: {
  entity?: GenderSectionEntity;
  usePronouns?: boolean;
  onSave?: (body: SaveBody) => Promise<void>;
  reload?: () => Promise<GenderSectionEntity>;
} = {}) {
  render(
    <GenderSection
      entity={entity}
      usePronouns={usePronouns}
      draftKey={DRAFT_KEY}
      onSave={onSave}
      reload={reload}
    />,
  );
  return { onSave, reload };
}

/** Opens the field's suggestions and picks one. */
function choose(field: string, option: string) {
  fireEvent.click(screen.getByRole("button", { name: field }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: option }),
  );
}

const ANAKIN_ROW = "Son of Anakin Skywalker → Daughter of Anakin Skywalker";
const LEIA_ROW = "Brother of Leia Organa → Sister of Leia Organa";

/** Opens the form, changes Luke's gender to Female, and saves. */
async function openRelabelDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Edit gender" }));
  choose("Gender", "Female");
  await clickSave();
  return screen.getByRole("dialog", { name: "Change relationship labels?" });
}

async function clickSave() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  });
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GenderSection", () => {
  it("the pronouns field is hidden while the world doesn't use pronouns", () => {
    renderSection({ usePronouns: false });

    fireEvent.click(screen.getByRole("button", { name: "Edit gender" }));

    expect(screen.getByRole("button", { name: "Gender" })).toHaveTextContent(
      "Male",
    );
    expect(
      screen.queryByRole("button", { name: "Pronouns" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Suggested pronouns/)).not.toBeInTheDocument();
  });

  it("suggests she/her for a female gender and saves it only when the author accepts", async () => {
    const { onSave } = renderSection({
      entity: { ...luke, targetRelationships: [], sourceRelationships: [] },
      usePronouns: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Edit gender and pronouns" }),
    );
    choose("Gender", "Female");

    expect(screen.getByText("Suggested pronouns: she/her")).toBeVisible();
    expect(screen.getByRole("button", { name: "Pronouns" })).toHaveTextContent(
      "Choose or type pronouns",
    );

    fireEvent.click(screen.getByRole("button", { name: "Use she/her" }));
    expect(screen.getByRole("button", { name: "Pronouns" })).toHaveTextContent(
      "she/her",
    );
    expect(screen.queryByText(/Suggested pronouns/)).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    await clickSave();

    expect(vi.mocked(onSave).mock.calls).toEqual([
      [{ character: { gender: "Female", pronouns: "she/her" } }],
    ]);
  });

  it("changing Luke to female asks to relabel Son of and Brother of, and saves the checked ones with the gender", async () => {
    const { onSave } = renderSection();

    const dialog = await openRelabelDialog();
    expect(onSave).not.toHaveBeenCalled();
    expect(within(dialog).getAllByRole("checkbox")).toEqual([
      within(dialog).getByRole("checkbox", { name: ANAKIN_ROW }),
      within(dialog).getByRole("checkbox", { name: LEIA_ROW }),
    ]);
    expect(
      within(dialog).getByRole("checkbox", { name: ANAKIN_ROW }),
    ).toBeChecked();
    expect(
      within(dialog).getByRole("checkbox", { name: LEIA_ROW }),
    ).toBeChecked();

    fireEvent.click(within(dialog).getByRole("checkbox", { name: LEIA_ROW }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    expect(vi.mocked(onSave).mock.calls).toEqual([
      [
        {
          character: { gender: "Female" },
          relabels: [
            {
              relationshipId: "r1",
              side: "target",
              from: "Son of",
              to: "Daughter of",
            },
          ],
          relabelsFromGender: "Male",
        },
      ],
    ]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit gender" }),
    ).toBeInTheDocument();
  });

  it("saves the gender alone when the author unchecks every relabel", async () => {
    const { onSave } = renderSection();

    const dialog = await openRelabelDialog();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: ANAKIN_ROW }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: LEIA_ROW }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    expect(vi.mocked(onSave).mock.calls).toEqual([
      [{ character: { gender: "Female" } }],
    ]);
  });

  it("goes back to the form without saving when the author chooses Back", async () => {
    const { onSave } = renderSection();

    fireEvent.click(screen.getByRole("button", { name: "Edit gender" }));
    choose("Gender", "Female");
    await clickSave();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gender" })).toHaveTextContent(
      "Female",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a relationship changed elsewhere shows which one and the reloaded list", async () => {
    const onSave = vi
      .fn<(body: SaveBody) => Promise<void>>()
      .mockRejectedValueOnce(
        new ApiError(
          409,
          {},
          'The relationship "Brother of Leia Organa" changed after the list was loaded. Reload the list and try again.',
        ),
      )
      .mockResolvedValueOnce(undefined);
    // Since the list loaded, the author relabeled Leia's side as "Sibling of".
    const reloaded: GenderSectionEntity = {
      ...luke,
      targetRelationships: [
        luke.targetRelationships[0]!,
        { ...luke.targetRelationships[1]!, targetLabel: "Sibling of" },
      ],
    };
    const reload = vi.fn(async () => reloaded);
    renderSection({ onSave, reload });

    const dialog = await openRelabelDialog();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    expect(reload).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      '"Brother of Leia Organa" changed since this list was made. The list below has been updated.',
    );
    expect(within(dialog).getAllByRole("checkbox")).toEqual([
      within(dialog).getByRole("checkbox", { name: ANAKIN_ROW }),
    ]);

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    const sonToDaughter = {
      relationshipId: "r1",
      side: "target",
      from: "Son of",
      to: "Daughter of",
    };
    expect(onSave.mock.calls).toEqual([
      [
        {
          character: { gender: "Female" },
          relabels: [
            sonToDaughter,
            {
              relationshipId: "r2",
              side: "target",
              from: "Brother of",
              to: "Sister of",
            },
          ],
          relabelsFromGender: "Male",
        },
      ],
      [
        {
          character: { gender: "Female" },
          relabels: [sonToDaughter],
          relabelsFromGender: "Male",
        },
      ],
    ]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("a gender changed elsewhere names the new gender and saves without relabels when none apply", async () => {
    const onSave = vi
      .fn<(body: SaveBody) => Promise<void>>()
      .mockRejectedValueOnce(
        new ApiError(
          409,
          {},
          `Luke Skywalker's gender changed to "Woman" after the list was loaded. Reload the list and try again.`,
        ),
      )
      .mockResolvedValueOnce(undefined);
    // Another tab made Luke a woman; his labels were left as they were.
    const reload = vi.fn(async () => ({
      ...luke,
      character: { gender: "Woman", pronouns: null },
    }));
    renderSection({ onSave, reload });

    const dialog = await openRelabelDialog();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      `Luke Skywalker's gender changed to "Woman" since this list was made. No labels need to change now. Save keeps the gender change.`,
    );
    expect(within(dialog).queryAllByRole("checkbox")).toEqual([]);

    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    expect(onSave.mock.calls[1]).toEqual([{ character: { gender: "Female" } }]);
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps pronouns that a co-author saved while the labels were being confirmed", async () => {
    const onSave = vi.fn<(body: SaveBody) => Promise<void>>(async () => {});
    const page = (entity: GenderSectionEntity) => (
      <LiveParts
        live
        model="Entity"
        id="luke"
        beginEditing={() => () => undefined}
      >
        <GenderSection
          entity={entity}
          usePronouns
          draftKey={DRAFT_KEY}
          onSave={onSave}
          reload={async () => entity}
        />
      </LiveParts>
    );
    const { rerender } = render(page(luke));
    fireEvent.click(
      screen.getByRole("button", { name: "Edit gender and pronouns" }),
    );
    choose("Gender", "Female");
    await clickSave();
    screen.getByRole("dialog", { name: "Change relationship labels?" });

    rerender(
      page({ ...luke, character: { gender: "Male", pronouns: "they/them" } }),
    );
    await clickSave();
    expect(onSave).not.toHaveBeenCalled();
    await clickSave();

    expect(onSave.mock.calls.map(([body]) => body.character)).toEqual([
      { gender: "Female", pronouns: "they/them" },
    ]);
  });

  it("staying in the same gender column saves without asking", async () => {
    const { onSave } = renderSection();

    fireEvent.click(screen.getByRole("button", { name: "Edit gender" }));
    fireEvent.click(screen.getByRole("button", { name: "Gender" }));
    const popup = within(screen.getByRole("dialog"));
    fireEvent.change(popup.getByRole("textbox"), { target: { value: "Man" } });
    fireEvent.keyDown(popup.getByRole("textbox"), { key: "Enter" });
    await clickSave();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(vi.mocked(onSave).mock.calls).toEqual([
      [{ character: { gender: "Man" } }],
    ]);
  });
});
