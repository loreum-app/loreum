import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SceneForm, sceneFormValues, type ScenePickers } from "./scene-form";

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

function renderForm(characterSlugs: string[]) {
  const onChange = vi.fn();
  render(
    <SceneForm
      projectSlug="galaxy"
      idPrefix="scene"
      values={{ ...sceneFormValues(), characterSlugs }}
      onChange={onChange}
      pickers={pickers}
      onSubmit={vi.fn()}
      onCancel={vi.fn()}
      submitLabel="Save"
      submitting={false}
    />,
  );
  return { onChange };
}

describe("Scene form cast", () => {
  it("shows an item in the cast by its name", () => {
    renderForm(["r2-d2"]);

    expect(screen.getByRole("button", { name: "Remove R2-D2" })).toBeTruthy();
  });

  it("offers items as well as characters to add to the cast", () => {
    const { onChange } = renderForm([]);
    fireEvent.click(
      screen.getByRole("button", { name: "Add character or item..." }),
    );

    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "R2-D2",
      }),
    );

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ characterSlugs: ["r2-d2"] }),
    );
  });
});
