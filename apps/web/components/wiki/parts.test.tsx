import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CalculatedValues, FieldDefinition } from "@loreum/types";
import {
  CustomFieldSheet,
  customFieldRows,
  filledSheetFields,
  TagList,
} from "./parts";
import { SearchIndexProvider } from "./search-index";

const homepage: FieldDefinition = {
  key: "homepage",
  label: "Homepage",
  type: "url",
};

function renderValue(value: string) {
  const [row] = customFieldRows([homepage], { homepage: value });
  return render(<>{row!.value}</>);
}

describe("customFieldRows", () => {
  it("links an http or https URL field value", () => {
    renderValue("https://mira.example/about");

    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "https://mira.example/about",
    );
    expect(screen.getByRole("link").textContent).toBe("mira.example/about");
    expect(screen.getByRole("link").getAttribute("rel")).toBe(
      "noopener noreferrer nofollow ugc",
    );
  });

  it("shows a stored javascript: URL as plain text, not a link", () => {
    const { container } = renderValue("javascript:alert(document.cookie)");

    expect(screen.queryByRole("link")).toBeNull();
    expect(container.textContent).toBe("javascript:alert(document.cookie)");
  });
});

describe("TagList", () => {
  it("shows a tag's color, and ignores a stored color that isn't a hex color", () => {
    const html = renderToStaticMarkup(
      <TagList
        tags={[
          { id: "1", name: "Sea", color: "#3366cc" },
          { id: "2", name: "Land", color: "red;position:fixed" },
        ]}
      />,
    );

    expect(html).toContain("background:#3366cc");
    expect(html).toContain("Land");
    expect(html).not.toContain("position:fixed");
  });
});

describe("the wiki's sheet", () => {
  const schema: FieldDefinition[] = [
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
      formula: "floor((strength - 10) / 2)",
      format: "signed",
      placement: "sheet",
    },
    {
      key: "wounds",
      label: "Wounds",
      type: "pool",
      poolStyle: "pips",
      placement: "sheet",
    },
    { key: "shields", label: "Shields", type: "pool", placement: "sheet" },
    {
      key: "cargo_per_crew",
      label: "Cargo per crew",
      type: "calculated",
      formula: "cargo / crew",
      placement: "sheet",
    },
    { key: "speed", label: "Speed", type: "number", placement: "sheet" },
    {
      key: "hardpoints",
      label: "Hardpoints",
      type: "table",
      placement: "sheet",
      columns: [
        { key: "hardpoint", label: "Hardpoint", type: "text" },
        { key: "weapon", label: "Weapon", type: "entity_ref" },
        { key: "dps", label: "DPS", type: "calculated", formula: "weapon.dps" },
      ],
    },
  ];
  const values = {
    strength: 16,
    wounds: { current: 1, max: 2 },
    shields: { current: 3840, max: 3840 },
    hardpoints: [
      { id: "r1", cells: { hardpoint: "Nose", weapon: "w1" } },
      { id: "r2", cells: { hardpoint: "Tail", weapon: "hidden" } },
    ],
  };
  const calculated: CalculatedValues = {
    strength_modifier: { value: 3, display: "+3" },
    cargo_per_crew: {
      value: null,
      display: "",
      error: "Crew is 0, so Cargo can't be divided by it.",
    },
    hardpoints: {
      rows: {
        r1: { dps: { value: 866.7, display: "866.7" } },
        r2: { dps: { value: null, display: "" } },
      },
    },
  };
  const fieldEntities = [
    {
      id: "w1",
      name: "Mass driver S3",
      slug: "mass-driver-s3",
      type: "ITEM" as const,
    },
  ];

  it("shows filled fields: the box with its note, pools, a failed calculation, and the table", () => {
    expect(
      filledSheetFields(schema, values, fieldEntities, calculated).map(
        (f) => f.key,
      ),
    ).toEqual([
      "strength",
      "strength_modifier",
      "wounds",
      "shields",
      "cargo_per_crew",
      "hardpoints",
    ]);
  });

  it("renders pips, a bar, the box note, and links only to records the reader can see", () => {
    const fields = filledSheetFields(schema, values, fieldEntities, calculated);
    const { container } = render(
      <SearchIndexProvider worldSlug="verse">
        <CustomFieldSheet
          fields={fields}
          values={values}
          fieldEntities={fieldEntities}
          calculated={calculated}
        />
      </SearchIndexProvider>,
    );

    expect(screen.getByRole("img", { name: "1 of 2" })).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Shields" })).toHaveAttribute(
      "aria-valuetext",
      "3,840 / 3,840",
    );
    expect(
      container.querySelector(".font-display")?.parentElement,
    ).toHaveTextContent("Strength16+3");
    // A failed calculation is a dash on the wiki, without the reason.
    expect(screen.queryByText(/Crew is 0/)).not.toBeInTheDocument();

    const rows = within(screen.getByRole("table", { name: "Hardpoints" }))
      .getAllByRole("row")
      .slice(1)
      .map((row) =>
        [...row.querySelectorAll("td")].map((cell) => cell.textContent),
      );
    expect(rows).toEqual([
      ["Nose", "Mass driver S3", "866.7"],
      ["Tail", "—Not filled in", "—Not filled in"],
    ]);
    expect(
      within(screen.getByRole("table", { name: "Hardpoints" })).getByRole(
        "link",
        { name: "Mass driver S3" },
      ),
    ).toHaveAttribute("href", "/worlds/verse/entities/mass-driver-s3");
  });
});
