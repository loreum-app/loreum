import { describe, it, expect } from "vitest";
import { headingText, splitArticle } from "./lore-contents";

describe("splitting a lore article into a lead and sections", () => {
  it("treats the text before the first heading as the lead and lists the headings as contents", () => {
    const article = splitArticle(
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

    expect(article).toEqual({
      lead: "The tide-wars left wreckage on these shores.",
      sections: [
        {
          heading: { id: "origins", text: "Origins", level: 2 },
          body: "It began at low water.",
        },
        {
          heading: { id: "the-first-raid", text: "The first raid", level: 3 },
          body: "Boats came at dawn.",
        },
        {
          heading: { id: "aftermath", text: "Aftermath", level: 2 },
          body: "Trade returned slowly.",
        },
      ],
      contents: [
        { id: "origins", text: "Origins", level: 2 },
        { id: "the-first-raid", text: "The first raid", level: 3 },
        { id: "aftermath", text: "Aftermath", level: 2 },
      ],
    });
  });

  it("drops a leading heading that repeats the article title", () => {
    const article = splitArticle(
      "# The Force\n\nAn energy field.\n\n## The Jedi Way\n\nKnowledge and defense.",
      "The Force",
    );

    expect(article.lead).toBe("An energy field.");
    expect(article.contents).toEqual([
      { id: "the-jedi-way", text: "The Jedi Way", level: 2 },
    ]);
  });

  it("keeps a top-level heading that differs from the title as a section", () => {
    const article = splitArticle("# Origins\n\nLong ago.", "The Force");

    expect(article).toEqual({
      lead: "",
      sections: [
        {
          heading: { id: "origins", text: "Origins", level: 2 },
          body: "Long ago.",
        },
      ],
      contents: [{ id: "origins", text: "Origins", level: 2 }],
    });
  });

  it("leaves headings deeper than three levels out of the contents", () => {
    const article = splitArticle("## Rites\n\n#### Minor rites\n\nSmall ones.");

    expect(article.sections.map((s) => s.heading)).toEqual([
      { id: "rites", text: "Rites", level: 2 },
      { id: "minor-rites", text: "Minor rites", level: 4 },
    ]);
    expect(article.contents).toEqual([
      { id: "rites", text: "Rites", level: 2 },
    ]);
  });

  it("gives repeated headings distinct anchors", () => {
    const article = splitArticle(
      "## Notes\n\nOne.\n\n## Notes\n\nTwo.\n\n## Notes\n\nThree.",
    );

    expect(article.contents.map((h) => h.id)).toEqual([
      "notes",
      "notes-2",
      "notes-3",
    ]);
  });

  it("does not split on heading-like lines inside fenced code", () => {
    const body = "```md\n## Not a heading\n```\n\nAfter the code.";
    const article = splitArticle(`Lead.\n\n## Example\n\n${body}`);

    expect(article.sections).toEqual([
      {
        heading: { id: "example", text: "Example", level: 2 },
        body,
      },
    ]);
  });

  it("does not treat a hash without a following space as a heading", () => {
    const article = splitArticle("#hashtag in the lead\n\n## Real");

    expect(article.lead).toBe("#hashtag in the lead");
    expect(article.contents.map((h) => h.text)).toEqual(["Real"]);
  });

  it("returns only a lead for an article without headings", () => {
    expect(splitArticle("Just one paragraph.")).toEqual({
      lead: "Just one paragraph.",
      sections: [],
      contents: [],
    });
  });
});

describe("heading text", () => {
  it("shows a reference's label, or its target when it has none", () => {
    expect(headingText("The fall of [[Saltmere]]")).toBe(
      "The fall of Saltmere",
    );
    expect(headingText("Rule of [[Ilsa Vane|the Cartographer]]")).toBe(
      "Rule of the Cartographer",
    );
  });

  it("removes emphasis, code marks, links, and closing hashes' escapes", () => {
    expect(
      headingText("**Bold** and _italic_ `code` [link](https://x.y)"),
    ).toBe("Bold and italic code link");
    expect(headingText("Price \\#1")).toBe("Price #1");
  });
});
