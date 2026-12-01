import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReferenceResolutions, ReferenceTarget } from "@loreum/types";
import { ReferenceMarkdown } from "./reference-markdown";

function target(over: Partial<ReferenceTarget>): ReferenceTarget {
  return {
    model: "Entity",
    id: "e1",
    name: "Kael",
    slug: "kael",
    kind: "CHARACTER",
    itemTypeId: null,
    itemTypeSlug: null,
    itemTypeName: null,
    summary: null,
    imageUrl: null,
    ...over,
  };
}

const hrefFor = (t: ReferenceTarget) => `/to/${t.slug}`;

describe("ReferenceMarkdown", () => {
  it("links resolved references, showing labels and names without prefixes", () => {
    const resolutions: ReferenceResolutions = {
      Kael: { status: "resolved", target: target({}) },
      "Location:Saltmere": {
        status: "resolved",
        target: target({
          id: "l1",
          name: "Saltmere",
          slug: "saltmere",
          kind: "LOCATION",
        }),
      },
    };
    render(
      <ReferenceMarkdown resolutions={resolutions} hrefFor={hrefFor}>
        {"[[Kael|The smith]] sails from [[Location:Saltmere]]."}
      </ReferenceMarkdown>,
    );

    expect(screen.getByRole("link", { name: "The smith" })).toHaveAttribute(
      "href",
      "/to/kael",
    );
    expect(screen.getByRole("link", { name: "Saltmere" })).toHaveAttribute(
      "href",
      "/to/saltmere",
    );
  });

  it("marks unresolved and ambiguous references as broken with an explanation", () => {
    const resolutions: ReferenceResolutions = {
      Nobody: { status: "unresolved" },
      Rook: {
        status: "ambiguous",
        candidates: [
          target({ name: "Rook", kind: "CHARACTER" }),
          target({ id: "l2", name: "Rook", kind: "LOCATION" }),
        ],
      },
    };
    render(
      <ReferenceMarkdown resolutions={resolutions} hrefFor={hrefFor}>
        {"Ask [[Nobody]] about [[Rook]]."}
      </ReferenceMarkdown>,
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Nobody")).toHaveAttribute(
      "title",
      'Nothing in this world is named "Nobody" yet.',
    );
    expect(screen.getByText("Rook")).toHaveAttribute(
      "title",
      '"Rook" matches more than one record: Rook (character), Rook (location). Add a type prefix, such as [[Location:Rook]].',
    );
  });

  it("keeps escaped brackets and references inside code as literal text", () => {
    const { container } = render(
      <ReferenceMarkdown resolutions={{}} hrefFor={hrefFor}>
        {"Write \\[[Name]] to link, or `[[Code]]` in code."}
      </ReferenceMarkdown>,
    );

    expect(container.textContent).toBe(
      "Write [[Name]] to link, or [[Code]] in code.",
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows references as plain text until resolutions arrive", () => {
    render(
      <ReferenceMarkdown hrefFor={hrefFor}>
        {"Meet [[Kael]]."}
      </ReferenceMarkdown>,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Kael")).not.toHaveAttribute("title");
  });

  it("keeps ordinary markdown links working", () => {
    render(
      <ReferenceMarkdown resolutions={{}} hrefFor={hrefFor}>
        {"See [the docs](https://example.com)."}
      </ReferenceMarkdown>,
    );
    expect(screen.getByRole("link", { name: "the docs" })).toHaveAttribute(
      "href",
      "https://example.com",
    );
  });
});
