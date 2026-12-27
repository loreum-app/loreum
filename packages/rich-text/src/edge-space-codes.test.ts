import { describe, expect, it } from "vitest";
import { withoutEdgeSpaceCodes } from "./edge-space-codes.js";
import { parseMarkdown, serializeMarkdown } from "./markdown.js";
import { richTextSchema } from "./schema.js";
import { markdownSamples } from "./test-samples.js";

describe("removing the codes of spaces at the edges of lines", () => {
  it.each([
    ["the end of a text", "The tide turns.&#x20;", "The tide turns."],
    ["the start of a text", "&#x20;The tide turns.", "The tide turns."],
    ["the end of a paragraph", "One.&#x20;\n\nTwo.", "One.\n\nTwo."],
    ["both sides of a line", "One.&#x20;\n&#x20;Two.", "One.\nTwo."],
    ["both sides of a line break", "One.&#x20;\\\n&#x20;Two.", "One.\\\nTwo."],
    ["several in a row", "One. &#x20; &#x20;", "One."],
    [
      "spaces before a code, which would break the line",
      "a  &#x20;\nb",
      "a\nb",
    ],
    ["a heading", "## Harbor&#x20;\n\nFog.", "## Harbor\n\nFog."],
    ["a quote", "> One.&#x20;\n> &#x20;Two.", "> One.\n> Two."],
    ["a nested list", "- One\n    - Two&#x20;\n", "- One\n    - Two\n"],
    ["formatting", "A **bell&#x20;**", "A **bell**"],
    ["after formatting", "A **bell**&#x20;", "A **bell**"],
    ["after a link to a record", "See [[Mira]]&#x20;", "See [[Mira]]"],
    ["Windows line ends", "One.&#x20;\r\nTwo.", "One.\r\nTwo."],
    [
      "a paragraph of nothing else",
      "One.\n\n&#x20;\n\nTwo.",
      "One.\n\n\n\nTwo.",
    ],
  ])("removes %s", (_, source, cleaned) => {
    expect(withoutEdgeSpaceCodes(source)).toBe(cleaned);
    expect(withoutEdgeSpaceCodes(cleaned)).toBe(cleaned);
  });

  it.each([
    ["inside a line", "One&#x20;two."],
    ["in inline code", "Write `&#x20;`"],
    ["in a fenced block", "```\nOne.&#x20;\n&#x20;Two.\n```"],
    ["in a fenced block of a list", "- ```\n  One.&#x20;\n  ```"],
    ["in an indented block", "One.\n\n    &#x20;Two.&#x20;"],
    ["in HTML", "<div>\nOne.&#x20;\n</div>"],
    ["written as text", "One.\\&#x20;"],
    ["that keep a heading mark a word", "&#x20;# One"],
    ["that keep a list mark a word", "&#x20;- One"],
    ["that keep a row between two others", "One\n&#x20;\nTwo"],
    ["that keep two lists apart", "- One\n\n&#x20;\n\n- Two"],
    ["of another character", "One.&#x21;"],
  ])("keeps codes %s", (_, source) => {
    expect(withoutEdgeSpaceCodes(source)).toBe(source);
  });

  it("removes the others when one has to stay", () => {
    expect(withoutEdgeSpaceCodes("One.&#x20;\n\n&#x20;# Two.&#x20;")).toBe(
      "One.\n\n&#x20;# Two.",
    );
  });

  it.each(Object.entries(markdownSamples))(
    "returns %s exactly as written",
    (_, source) => {
      expect(withoutEdgeSpaceCodes(`${source}\n\nOne.&#x20;`)).toBe(
        `${source}\n\nOne.`,
      );
    },
  );

  it("leaves a text that the editor returns as it is", () => {
    const cleaned = withoutEdgeSpaceCodes("- One.&#x20;\n\nA **bell&#x20;**");
    const snapshot = parseMarkdown(richTextSchema, cleaned);

    expect(serializeMarkdown(snapshot.doc, snapshot)).toBe(cleaned);
  });
});
