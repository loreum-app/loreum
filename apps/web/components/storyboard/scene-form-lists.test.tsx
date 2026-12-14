import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  SceneForm,
  sceneFormValues,
  sceneUpdateBody,
  type OutlineScene,
  type ScenePickers,
} from "./scene-form";

const place = (id: string, name: string) => ({ id, name, slug: id });

const scene: OutlineScene = {
  id: "scene-1",
  chapterId: "chapter-1",
  title: "Duel",
  sequenceNumber: 1,
  description: null,
  styleNotes: null,
  wordCount: 0,
  draftStatus: "outline",
  plotline: place("fall", "The Fall"),
  plotlines: [place("fall", "The Fall"), place("rise", "The Rise")],
  characters: [
    {
      entityId: "obi-wan",
      role: null,
      isPov: true,
      entity: {
        ...place("obi-wan", "Obi-Wan"),
        type: "CHARACTER",
        itemTypeSlug: null,
      },
    },
    {
      entityId: "anakin",
      role: null,
      isPov: true,
      entity: {
        ...place("anakin", "Anakin"),
        type: "CHARACTER",
        itemTypeSlug: null,
      },
    },
  ],
  location: place("mustafar", "Mustafar"),
  locations: [
    place("mustafar", "Mustafar"),
    place("polis-massa", "Polis Massa"),
  ],
  timelineEvent: null,
};

describe("Scene form lists", () => {
  it("sends every POV, location and plotline in order, main first", () => {
    expect(sceneUpdateBody(sceneFormValues(scene))).toMatchObject({
      povCharacterSlugs: ["obi-wan", "anakin"],
      locationSlugs: ["mustafar", "polis-massa"],
      plotlineSlugs: ["fall", "rise"],
    });
  });

  it("adds another location after the main one", () => {
    const onChange = vi.fn();
    const pickers: ScenePickers = {
      plotlines: [],
      characters: [],
      castMembers: [],
      locations: [
        {
          id: "mustafar",
          name: "Mustafar",
          slug: "mustafar",
          type: "LOCATION",
        },
        {
          id: "coruscant",
          name: "Coruscant",
          slug: "coruscant",
          type: "LOCATION",
        },
      ],
      timelineEvents: [],
      createEntity: vi.fn(),
      createPlotline: vi.fn(),
      createTimelineEvent: vi.fn(),
    };
    render(
      <SceneForm
        projectSlug="galaxy"
        idPrefix="scene"
        values={{ ...sceneFormValues(), locationSlugs: ["mustafar"] }}
        onChange={onChange}
        pickers={pickers}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        submitLabel="Save"
        submitting={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add location..." }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Coruscant",
      }),
    );

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ locationSlugs: ["mustafar", "coruscant"] }),
    );
  });
});
