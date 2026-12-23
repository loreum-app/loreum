import { render, screen, within } from "@testing-library/react";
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
    imageCrop: null,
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

  it("names the similar records an unresolved reference may have meant", () => {
    const resolutions: ReferenceResolutions = {
      "Order 66": {
        status: "unresolved",
        suggestions: [
          target({ model: "TimelineEvent", name: "Execute Order 66" }),
          target({ name: "Order 66 Memorial", kind: "LOCATION" }),
        ],
      },
    };
    render(
      <ReferenceMarkdown resolutions={resolutions} hrefFor={hrefFor}>
        {"It began with [[Order 66]]."}
      </ReferenceMarkdown>,
    );

    expect(screen.getByText("Order 66")).toHaveAttribute(
      "title",
      'Nothing in this world is named "Order 66" yet. Did you mean: Execute Order 66, Order 66 Memorial?',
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

  it("loads uploaded images through the resolver and shows their captions", () => {
    render(
      <ReferenceMarkdown
        resolutions={{}}
        hrefFor={hrefFor}
        resolveImageSrc={(id) => `/files/${id}`}
      >
        {"![The harbour at dusk](image:abc123)"}
      </ReferenceMarkdown>,
    );
    expect(
      screen.getByRole("img", { name: "The harbour at dusk" }),
    ).toHaveAttribute("src", "/files/abc123");
    expect(screen.getByText("The harbour at dusk")).toHaveClass(
      "markdown-figure-caption",
    );
  });

  it("shows the caption in place of an uploaded image it cannot load", () => {
    const { container } = render(
      <ReferenceMarkdown resolutions={{}} hrefFor={hrefFor}>
        {"![The harbour at dusk](image:abc123)"}
      </ReferenceMarkdown>,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("The harbour at dusk")).toHaveClass(
      "markdown-image-missing",
    );
  });

  it("loads images with ordinary URLs as written", () => {
    render(
      <ReferenceMarkdown resolutions={{}} hrefFor={hrefFor}>
        {"![Map](https://example.com/map.png)"}
      </ReferenceMarkdown>,
    );
    expect(screen.getByRole("img", { name: "Map" })).toHaveAttribute(
      "src",
      "https://example.com/map.png",
    );
  });

  it("renders an inline value as one span with its reference linked and no blocks", () => {
    const { container } = render(
      <ReferenceMarkdown
        resolutions={{ Kael: { status: "resolved", target: target({}) } }}
        hrefFor={hrefFor}
        inline
      >
        {"Held by **[[Kael]]**\n\n# Not a heading"}
      </ReferenceMarkdown>,
    );
    expect(container.innerHTML).toBe(
      '<span>Held by <strong><a class="reference-link" href="/to/kael">Kael</a></strong>\nNot a heading</span>',
    );
  });
});

describe("ReferenceMarkdown with secret sections", () => {
  const text =
    "[[Kael]] ate.\n\n<!-- loreum:section feast1 -->\n\nThen [[Mira]] left.";
  const resolutions: ReferenceResolutions = Object.fromEntries(
    ["Kael", "Ilsa", "Mira"].map((name) => [
      name,
      {
        status: "resolved",
        target: target({ id: name, name, slug: name.toLowerCase() }),
      },
    ]),
  );

  it("shows a section's blocks in place of its marker, with its links", () => {
    render(
      <ReferenceMarkdown
        resolutions={resolutions}
        hrefFor={hrefFor}
        sections={{
          list: [{ id: "feast1", body: "# Poison\n\n[[Ilsa]] saw." }],
          render: (id, content) => <aside aria-label={id}>{content}</aside>,
        }}
      >
        {text}
      </ReferenceMarkdown>,
    );
    const links = screen.getAllByRole("link").map((l) => l.textContent);
    expect(links).toEqual(["Kael", "Ilsa", "Mira"]);
    const section = screen.getByRole("complementary", { name: "feast1" });
    expect(within(section).getByRole("heading")).toHaveTextContent("Poison");
    expect(within(section).getByRole("link")).toHaveTextContent("Ilsa");
    expect(within(section).getByText(/saw\.$/)).toHaveTextContent("Ilsa saw.");
  });

  it("shows nothing for a marker when the reader has no sections", () => {
    const { container } = render(
      <ReferenceMarkdown resolutions={resolutions} hrefFor={hrefFor}>
        {text}
      </ReferenceMarkdown>,
    );
    expect(container.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Kael ate. Then Mira left.",
    );
  });
});
