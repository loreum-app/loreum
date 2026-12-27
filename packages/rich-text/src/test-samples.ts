import { sectionMarker, type DraftSection } from "./section-markers.js";

/*
 * Texts that must come back exactly as they were written, from the editor and
 * from a shared document.
 */

export const markdownSamples: Record<string, string> = {
  headings: "# One\n\n## Two\n\nSetext title\n============\n\n### Closed ###\n",
  "bullet lists with every marker and nesting":
    "- a\n- b\n  - nested\n    - deeper\n- c\n\n* star\n* list\n\n+ plus\n",
  "ordered lists with a start and a parenthesis":
    "3) three\n4) four\n\n1. one\n1. one again\n",
  "loose lists": "- first\n\n- second\n\n  with a second paragraph\n",
  emphasis:
    "Some _em_ and __strong__ and *em* **strong** ***both*** ~~gone~~ ~one~.",
  links:
    'A [link](https://a.example "Title"), <https://auto.example>, https://bare.example, and [a ref][r].\n\n[r]: https://r.example\n',
  "inline and fenced code":
    "Use `code` and ``a ` b``.\n\n```ts title=x\nconst a = [[NotRef]];\n```\n\n~~~\ntilde fence\n~~~\n\n    indented\n    code\n",
  blockquotes: "> one\nlazy continuation\n> > nested\n\n> - list in a quote\n",
  references:
    "See [[Ilsa Vane]], [[Ilsa Vane|her apprentice]], [[Location:Saltmere]], \\[[escaped]], `[[in code]]`, and [[ padded | label ]].",
  tables: "| Name | Role |\n|:--|--:|\n| [[Kael]] | *smith* |\n| short row |\n",
  "inline images":
    '![A caption](image:abc123)\n\nText with ![](https://x.example/a.png "t") and ![x](image:9) inline.',
  "hard and soft line breaks": "line one  \nline two\\\nline three\nsoft wrap",
  "raw HTML and entities":
    "<div>\nblock\n</div>\n\nText <b>bold</b> &amp; &copy; \\* \\_",
  footnotes: "Text[^1].\n\n[^1]: The note.\n",
  "task lists": "- [ ] todo\n- [x] done\n",
  "extra blank lines and edge whitespace":
    "\n\n  Para with leading spaces\n\n\n\nAfter a wide gap   \n\n",
  "Windows line endings": "One\r\n\r\n- a\r\n- b\r\n",
  "horizontal rules": "***\n\n---\n\n___",
  "an empty text": "",
  "a whitespace-only text": "   \n",
};

/** Text formatting on, and next to, everything in a line that is not text. */
export const formattedSamples: Record<string, string> = {
  "formatted references":
    "**[[Kael]]**, *[[Kael|him]]*, ~~[[Kael]]~~, ***[[Kael]]***, and **by [[Kael]] alone**.",
  "references inside links":
    '[[[Kael]]](https://a.example), [see [[Kael]] now](https://a.example "Title"), and **[[[Kael]]](https://a.example)**.',
  "code inside bold and links":
    "**Use `code` now**, [`code`](https://a.example), and ***`code`***.",
  "formatted images, raw HTML, and line breaks":
    "**![x](image:9)**, [![x](image:9)](https://a.example), *a <br> b*, **a  \nb**.",
  "formatting in every kind of block":
    "## A **[[Kael]]**\n\n- *[[Kael]]*\n  1. **[[Kael]]**\n\n> ~~[[Kael]]~~\n\n| **[[Kael]]** |\n| --- |\n| *[[Kael]]* |\n",
};

export const FEAST = "feast00000000000000000000";
export const VIAL = "vial000000000000000000000";
export const FEAST_LINE = sectionMarker(FEAST);

export function section(
  id: string,
  body: string,
  grantCount: number | null = 2,
): DraftSection {
  return { id, body, grantCount };
}

export const sectionSamples: Record<
  string,
  { text: string; sections: DraftSection[] }
> = {
  "a section between paragraphs": {
    text: `The king died, they _said_.\n\n${FEAST_LINE}\n\nThe court mourned.\n`,
    sections: [section(FEAST, "The duke poisoned it. [[Kael|He]] saw.")],
  },
  "sections of every block, with their own spacing": {
    text: `${FEAST_LINE}\n\n\n\n* a\n* b\n${sectionMarker(VIAL)}\nAfter   \n\n`,
    sections: [
      section(
        FEAST,
        "\n# One\n\n\n+ x\n+ y\n\n| a | b |\n|--|--|\n| 1 | 2 |\n",
      ),
      section(VIAL, "- [ ] todo\n\n<b>raw</b>\n\n> quote\n> > more", null),
    ],
  },
  "Windows line endings": {
    text: `One\r\n\r\n${FEAST_LINE}\r\n\r\nTwo\r\n`,
    sections: [section(FEAST, "- a\r\n- b\r\n")],
  },
  "an empty section": {
    text: FEAST_LINE,
    sections: [section(FEAST, "")],
  },
  "a marker with no section": {
    text: `Before\n\n${sectionMarker(VIAL)}\n\nAfter`,
    sections: [],
  },
  "a marker inside a quote": {
    text: `> ${FEAST_LINE}\n\nAfter`,
    sections: [],
  },
};
