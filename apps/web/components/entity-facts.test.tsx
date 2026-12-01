import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { CHARACTER_SPECIES_OPTIONS } from "@/lib/entity-options";
import { EntityFacts, type FieldConfig } from "./entity-facts";

const species: FieldConfig = {
  key: "species",
  label: "Species",
  type: "select",
  options: CHARACTER_SPECIES_OPTIONS,
};

describe("EntityFacts", () => {
  it("shows a chosen option's label in the edit dropdown, not the stored value", () => {
    render(
      <EntityFacts fields={[species]} values={{ species: "ai" }} editing />,
    );

    expect(screen.getByRole("combobox")).toHaveTextContent("AI");
  });

  it("shows a chosen option's label in the record view", () => {
    render(
      <EntityFacts
        fields={[species]}
        values={{ species: "ai" }}
        editing={false}
      />,
    );

    expect(screen.getByText("Species").nextSibling).toHaveTextContent("AI");
  });
});
