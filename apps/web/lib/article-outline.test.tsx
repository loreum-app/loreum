import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import type { ReferenceResolutions, ReferenceTarget } from "@loreum/types";
import { ReferenceMarkdown } from "@/components/references/reference-markdown";
import { extractArticleOutline, markdownPlainText } from "./article-outline";

describe("article outline", () => {
  it("lists sections and subsections with anchors and takes the text before them as the lead", () => {
    const outline = extractArticleOutline(
      [
        "The tide-wars left wreckage on these shores.",
        "",
        "## Origins",
        "It began at low water.",
        "",
        "### The first raid",
        "Boats came at dawn.",
        "",
        "## Aftermath",
        "Trade returned slowly.",
      ].join("\n"),
    );

    expect(outline).toEqual({
      lead: "The tide-wars left wreckage on these shores.",
      headings: [
        { id: "origins", text: "Origins", level: 2 },
        { id: "the-first-raid", text: "The first raid", level: 3 },
        { id: "aftermath", text: "Aftermath", level: 2 },
      ],
      contents: [
        { id: "origins", text: "Origins", level: 2 },
        { id: "the-first-raid", text: "The first raid", level: 3 },
        { id: "aftermath", text: "Aftermath", level: 2 },
      ],
    });
  });

  it("drops a leading heading that repeats the title, so the lead follows it", () => {
    const outline = extractArticleOutline(
      "# The Force\n\nAn energy field.\n\n## The Jedi Way\n\nKnowledge.",
      { title: "The Force" },
    );

    expect(outline.lead).toBe("An energy field.");
    expect(outline.contents).toEqual([
      { id: "the-jedi-way", text: "The Jedi Way", level: 2 },
    ]);
  });

  it("keeps a top-level heading that differs from the title as a section", () => {
    expect(
      extractArticleOutline("# Origins\n\nLong ago.", { title: "The Force" }),
    ).toEqual({
      lead: "",
      headings: [{ id: "origins", text: "Origins", level: 2 }],
      contents: [{ id: "origins", text: "Origins", level: 2 }],
    });
  });

  it("leaves headings deeper than three levels out of the contents", () => {
    const outline = extractArticleOutline(
      "## Rites\n\n#### Minor rites\n\nSmall.",
    );

    expect(outline.headings).toEqual([
      { id: "rites", text: "Rites", level: 2 },
      { id: "minor-rites", text: "Minor rites", level: 4 },
    ]);
    expect(outline.contents).toEqual([
      { id: "rites", text: "Rites", level: 2 },
    ]);
  });

  it("gives repeated headings distinct anchors", () => {
    const outline = extractArticleOutline(
      "## Notes\n\nOne.\n\n## Notes\n\nTwo.\n\n## Notes\n\nThree.",
    );

    expect(outline.contents.map((h) => h.id)).toEqual([
      "notes",
      "notes-2",
      "notes-3",
    ]);
  });

  it("ignores heading-like lines inside fenced code and hashes without a space", () => {
    const outline = extractArticleOutline(
      "#hashtag lead\n\n```md\n## Not a heading\n```\n\n## Real",
    );

    expect(outline.lead).toBe("#hashtag lead\n\n```md\n## Not a heading\n```");
    expect(outline.contents.map((h) => h.text)).toEqual(["Real"]);
  });

  it("reads references in headings as their label or target and keeps them in the lead", () => {
    const outline = extractArticleOutline(
      "Ruled by [[Ilsa Vane]].\n\n## The fall of [[Saltmere]]\n\n## Rule of [[Ilsa Vane|the Cartographer]]",
    );

    expect(outline.lead).toBe("Ruled by [[Ilsa Vane]].");
    expect(outline.contents).toEqual([
      { id: "the-fall-of-saltmere", text: "The fall of Saltmere", level: 2 },
      {
        id: "rule-of-the-cartographer",
        text: "Rule of the Cartographer",
        level: 2,
      },
    ]);
  });

  it("removes emphasis and code marks from heading text", () => {
    expect(
      extractArticleOutline("## **Bold** and _italic_ `code`").contents,
    ).toEqual([
      { id: "bold-and-italic-code", text: "Bold and italic code", level: 2 },
    ]);
  });
});

describe("rendering an article with an outline", () => {
  const saltmere: ReferenceTarget = {
    model: "Entity",
    id: "l1",
    name: "Saltmere",
    slug: "saltmere",
    kind: "LOCATION",
    itemTypeId: null,
    itemTypeSlug: null,
    itemTypeName: null,
    summary: null,
    imageUrl: null,
    imageCrop: null,
  };
  const resolutions: ReferenceResolutions = {
    Saltmere: { status: "resolved", target: saltmere },
  };
  const markdown =
    "# The Tide-Wars\n\nLead text.\n\n## The fall of [[Saltmere]]\n\nSee [the ledger][ledger].\n\n### Aftermath\n\nMore in [the ledger][ledger].\n\n[ledger]: https://example.com/ledger";

  it("puts the outline's ids on the rendered headings, in one document", () => {
    const { container } = render(
      <ReferenceMarkdown
        resolutions={resolutions}
        hrefFor={(t) => `/to/${t.slug}`}
        outline={{ title: "The Tide-Wars" }}
      >
        {markdown}
      </ReferenceMarkdown>,
    );
    const outline = extractArticleOutline(markdown, {
      title: "The Tide-Wars",
    });

    const rendered = [...container.querySelectorAll("h1, h2, h3, h4")].map(
      (h) => ({ tag: h.tagName, id: h.id, text: h.textContent }),
    );
    expect(rendered).toEqual(
      outline.headings.map((h) => ({
        tag: `H${h.level}`,
        id: h.id,
        text: h.text,
      })),
    );
    expect(rendered.map((h) => h.tag)).toEqual(["H2", "H3"]);
  });

  it("links a reference inside a heading and resolves link definitions across sections", () => {
    const { container } = render(
      <ReferenceMarkdown
        resolutions={resolutions}
        hrefFor={(t) => `/to/${t.slug}`}
        outline={{ title: "The Tide-Wars" }}
      >
        {markdown}
      </ReferenceMarkdown>,
    );

    expect(
      container.querySelector("h2 a.reference-link")?.getAttribute("href"),
    ).toBe("/to/saltmere");
    expect(
      [...container.querySelectorAll("p a")].map((a) => a.getAttribute("href")),
    ).toEqual(["https://example.com/ledger", "https://example.com/ledger"]);
  });

  it("leaves headings alone without an outline", () => {
    const { container } = render(
      <ReferenceMarkdown hrefFor={(t) => `/to/${t.slug}`}>
        {"# Title\n\n## Part"}
      </ReferenceMarkdown>,
    );

    expect(
      [...container.querySelectorAll("h1, h2")].map((h) => [h.tagName, h.id]),
    ).toEqual([
      ["H1", ""],
      ["H2", ""],
    ]);
  });
});

describe("plain text of a lead", () => {
  it("keeps link and reference words and drops URLs and link definitions", () => {
    expect(
      markdownPlainText(
        "An order of [[The Force|Force]] users. See [the archive][arch] and **[notes](https://x.y)**.\n\n[arch]: https://example.com/archive",
      ),
    ).toBe("An order of Force users. See the archive and notes.");
  });
});

it("numbers repeated headings across the text and its secret sections", () => {
  const outline = extractArticleOutline(
    "## The feast\n\n<!-- loreum:section feast1 -->\n\n## The feast",
    {},
    [{ id: "feast1", body: "## The feast" }],
  );
  expect(outline.contents.map((heading) => heading.id)).toEqual([
    "the-feast",
    "the-feast-2",
    "the-feast-3",
  ]);
});
