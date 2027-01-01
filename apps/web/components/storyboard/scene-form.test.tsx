import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkFormat } from "@loreum/types";
import {
  SceneForm,
  sceneCreateBody,
  sceneFormValues,
  sceneUpdateBody,
  upgradeSceneValues,
  type CastChoice,
  type ScenePickers,
} from "./scene-form";

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  api: vi.fn(async () => []),
}));

const luke = {
  id: "e1",
  name: "Luke Skywalker",
  slug: "luke",
  type: "CHARACTER",
};
const r2 = { id: "e2", name: "R2-D2", slug: "r2-d2", type: "ITEM" };

const pickers: ScenePickers = {
  plotlines: [],
  characters: [luke],
  castMembers: [luke, r2],
  locations: [],
  timelineEvents: [],
  createEntity: vi.fn(),
  createPlotline: vi.fn(),
  createTimelineEvent: vi.fn(),
};

const present = (slug: string, isPov = false): CastChoice => ({
  rowId: slug,
  isPov,
});

function renderForm(cast: CastChoice[], format: WorkFormat = "NOVEL") {
  const onChange = vi.fn();
  const form = (cast: CastChoice[]) => (
    <SceneForm
      projectSlug="galaxy"
      idPrefix="scene"
      values={{ ...sceneFormValues(), cast }}
      onChange={onChange}
      pickers={pickers}
      onSubmit={vi.fn()}
      onCancel={vi.fn()}
      submitLabel="Save"
      submitting={false}
      format={format}
    />
  );
  const { rerender } = render(form(cast));
  return {
    onChange,
    /** The cast that the form asked for last, shown in it. */
    follow: () => {
      const { cast } = onChange.mock.lastCall![0];
      rerender(form(cast));
      return cast;
    },
  };
}

const pov = (name: string) =>
  screen.queryByRole("button", { name: `POV: ${name}` });

describe("Scene form cast", () => {
  it("shows an item in the cast by its name", () => {
    renderForm([present("r2-d2")]);

    expect(screen.getByRole("button", { name: "Remove R2-D2" })).toBeTruthy();
  });

  it("offers items as well as characters to add to the cast", () => {
    const { onChange } = renderForm([]);
    fireEvent.click(screen.getByLabelText("Characters"));

    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "R2-D2",
      }),
    );

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ cast: [present("r2-d2")] }),
    );
  });

  it("marks a character in a novel's scene as the POV and takes the mark off, keeping them in the scene", () => {
    const { follow } = renderForm([present("luke"), present("r2-d2")]);
    expect(pov("Luke Skywalker")).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(pov("Luke Skywalker")!);
    const marked = follow();
    expect(pov("Luke Skywalker")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(pov("Luke Skywalker")!);

    expect([marked, follow()]).toEqual([
      [present("luke", true), present("r2-d2")],
      [present("luke"), present("r2-d2")],
    ]);
  });

  it("offers no POV mark for an item, or in a work that isn't a novel", () => {
    renderForm([present("r2-d2")]);
    expect(pov("R2-D2")).toBeNull();

    renderForm([present("luke")], "GAME");
    expect(pov("Luke Skywalker")).toBeNull();
  });

  it("lets a POV mark that a game's scene already has be taken off and put back", () => {
    const { follow } = renderForm([present("luke", true)], "GAME");

    fireEvent.click(pov("Luke Skywalker")!);
    const without = follow();
    fireEvent.click(pov("Luke Skywalker")!);

    expect([without, follow()]).toEqual([
      [present("luke")],
      [present("luke", true)],
    ]);
  });
});

describe("What a scene's form sends", () => {
  it("sends the POV characters and everyone else together", () => {
    const cast = [present("luke", true), present("r2-d2")];
    const lists = {
      povCharacterSlugs: ["luke"],
      characterSlugs: ["r2-d2"],
    };

    expect(sceneUpdateBody({ cast })).toEqual(lists);
    expect(sceneCreateBody({ ...sceneFormValues(), cast })).toMatchObject(
      lists,
    );
  });

  it("keeps the characters of a draft from when the POV had its own field", () => {
    const { cast, ...rest } = sceneFormValues();
    expect(cast).toEqual([]);

    expect(
      upgradeSceneValues({
        ...rest,
        povSlugs: ["luke"],
        characterSlugs: ["r2-d2", "luke", "ben"],
      }),
    ).toEqual({
      ...rest,
      cast: [present("ben"), present("luke", true), present("r2-d2")],
    });
  });
});
