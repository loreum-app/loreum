import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  CHARACTER_ROLE_OPTIONS,
  CHARACTER_SPECIES_OPTIONS,
} from "@/lib/entity-options";
import { EntityFacts, type FieldConfig } from "./entity-facts";

const species: FieldConfig = {
  key: "species",
  label: "Species",
  options: CHARACTER_SPECIES_OPTIONS,
};

const role: FieldConfig = {
  key: "role",
  label: "Narrative Role",
  options: CHARACTER_ROLE_OPTIONS,
};

describe("EntityFacts", () => {
  it("shows a chosen suggestion's label in the editor, not the stored value", () => {
    render(
      <EntityFacts fields={[species]} values={{ species: "ai" }} editing />,
    );

    expect(screen.getByLabelText("Species")).toHaveTextContent("AI");
  });

  it("shows a chosen suggestion's label in the record view", () => {
    render(
      <EntityFacts
        fields={[species]}
        values={{ species: "ai" }}
        editing={false}
      />,
    );

    expect(screen.getByText("Species").nextSibling).toHaveTextContent("AI");
  });

  it("keeps a stored value that isn't a suggestion selected in the editor", () => {
    render(<EntityFacts fields={[role]} values={{ role: "mentor" }} editing />);

    const picker = screen.getByLabelText("Narrative Role");
    expect(picker).toHaveTextContent("mentor");
    fireEvent.click(picker);
    expect(screen.getByRole("button", { name: "mentor" })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("saves a typed value that isn't a suggestion", () => {
    const onChange = vi.fn();
    render(
      <EntityFacts
        fields={[role]}
        values={{ role: "" }}
        editing
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByLabelText("Narrative Role"));
    fireEvent.change(
      screen.getByLabelText("Search or type a narrative role..."),
      {
        target: { value: "Mentor" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Use “Mentor”" }));

    expect(onChange.mock.calls).toEqual([["role", "Mentor"]]);
  });

  it("stores a suggestion's value when its label is typed", () => {
    const onChange = vi.fn();
    render(
      <EntityFacts
        fields={[role]}
        values={{ role: "" }}
        editing
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByLabelText("Narrative Role"));
    fireEvent.change(
      screen.getByLabelText("Search or type a narrative role..."),
      {
        target: { value: "PROTAGONIST" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Use “PROTAGONIST”" }));

    expect(onChange.mock.calls).toEqual([["role", "protagonist"]]);
  });
});
