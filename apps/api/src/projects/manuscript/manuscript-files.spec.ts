import { strFromU8, unzipSync } from "fflate";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  buildManuscript,
  ManuscriptAborted,
  ManuscriptTooLarge,
} from "./build-manuscript";
import { epubFile } from "./epub-file";
import { directionRuns, xmlSafe, type Manuscript } from "./manuscript";
import { aboutWords, shortTitle, wordFile } from "./word-file";

const scene = (text: string) => ({ text, words: [] });

function manuscript(changes: Partial<Manuscript> = {}): Manuscript {
  return {
    title: "The Last Ferry",
    author: "Ana Pereira",
    language: "en-GB",
    wordCount: 1234,
    identifier: "0f0e0d0c-0b0a-8908-a706-050403020100",
    createdAt: new Date("2026-05-01T12:00:00Z"),
    parts: [{ heading: "Chapter 1: Low Water", scenes: [scene("Rain.")] }],
    pictures: new Map(),
    ...changes,
  };
}

const files = (file: Uint8Array): Record<string, string> =>
  Object.fromEntries(
    Object.entries(unzipSync(file)).map(([path, data]) => [
      path,
      strFromU8(data),
    ]),
  );

const word = async (
  changes: Partial<Manuscript> = {},
  layout: "standard" | "plain" = "standard",
) => files(await wordFile(manuscript(changes), layout));
const epub = (changes: Partial<Manuscript> = {}) =>
  files(epubFile(manuscript(changes)));

/** Each paragraph of a Word document as its style and its words. */
function paragraphs(xml: string): [style: string, text: string][] {
  return [...xml.matchAll(/<w:p>.*?<\/w:p>/gs)].map(([paragraph]) => [
    /<w:pStyle w:val="([^"]*)"/.exec(paragraph)?.[1] ?? "",
    [...paragraph.matchAll(/<w:t [^>]*>([^<]*)</g)]
      .map((match) => match[1])
      .join(""),
  ]);
}

const picture = async () => ({
  type: "png" as const,
  data: await sharp({
    create: { width: 1200, height: 600, channels: 3, background: "#357" },
  })
    .png()
    .toBuffer(),
  width: 1200,
  height: 600,
});

describe("wordFile", () => {
  it("writes a title page, then each part from a new page with breaks between its scenes", async () => {
    const { "word/document.xml": document } = await word({
      parts: [
        { heading: "Chapter 1", scenes: [scene("Rain."), scene("Sun.")] },
        { heading: "Chapter 2", scenes: [scene("## A letter\n\nWind.")] },
      ],
    });

    expect(paragraphs(document!)).toEqual([
      ["", "About 1,200 words"],
      ["Title", "The Last Ferry"],
      ["", "Ana Pereira"],
      ["Heading1", "Chapter 1"],
      ["BodyText", "Rain."],
      ["SceneBreak", "#"],
      ["BodyText", "Sun."],
      ["Heading1", "Chapter 2"],
      ["Heading3", "A letter"],
      ["BodyText", "Wind."],
    ]);
    expect(document!.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1);
  });

  it("heads each page of the standard layout with the author, the title, and the page number", async () => {
    const { "word/header1.xml": header } = await word();

    expect(paragraphs(header!)).toEqual([
      ["", "Ana Pereira / THE LAST FERRY / "],
    ]);
    expect(header).toContain("PAGE");
  });

  it("holds the typed author and nothing for an empty one", async () => {
    const named = await word();
    const unnamed = await word({ author: "" });

    expect(named["docProps/core.xml"]).toContain(
      "<dc:creator>Ana Pereira</dc:creator><cp:lastModifiedBy>Ana Pereira</cp:lastModifiedBy>",
    );
    expect(Object.values(unnamed).join()).not.toMatch(
      /Ana|Un-named|<dc:creator>[^<]|<cp:lastModifiedBy>[^<]/,
    );
  });

  it("starts each numbered list at its own number", async () => {
    const { "word/numbering.xml": numbering } = await word({
      parts: [
        { heading: "One", scenes: [scene("1. a\n2. b\n\nText\n\n7. c")] },
      ],
    });

    expect(
      [
        ...numbering!.matchAll(
          /<w:start w:val="(\d+)"\/><w:numFmt w:val="decimal"/g,
        ),
      ].map((match) => match[1]),
    ).toEqual(["1", "7"]);
  });

  it("writes a number too high for Word's lists as words", async () => {
    const { "word/document.xml": document } = await word({
      parts: [{ heading: "One", scenes: [scene("45000. soldiers")] }],
    });

    expect(paragraphs(document!).at(-1)).toEqual([
      "BodyText",
      "45000. soldiers",
    ]);
  });

  it("writes a note once, and its number again where the text refers to it later", async () => {
    const { "word/footnotes.xml": footnotes, "word/document.xml": document } =
      await word({
        parts: [
          {
            heading: "One",
            scenes: [
              scene("A[^n] b[^m] c[^n].\n\n[^n]: See *it*.\n[^m]: Or not."),
              scene("D[^n].\n\n[^n]: Another."),
            ],
          },
        ],
      });

    expect(
      paragraphs(footnotes!).filter(([style]) => style === "NoteText"),
    ).toEqual([
      ["NoteText", " See it."],
      ["NoteText", " Or not."],
      ["NoteText", " Another."],
    ]);
    expect(
      [...document!.matchAll(/<w:footnoteReference w:id="(\d+)"/g)].map(
        (match) => match[1],
      ),
    ).toEqual(["1", "2", "3"]);
    expect(document).toMatch(
      /<w:bookmarkStart w:name="_RefNote1" w:id="\d+"\/><w:r>(?:(?!<\/w:r>).)*<w:footnoteReference w:id="1"\/><\/w:r><w:bookmarkEnd/,
    );
    expect(document!.match(/<w:fldSimple.*?<\/w:fldSimple>/g)).toEqual([
      '<w:fldSimple w:instr="NOTEREF _RefNote1 \\f \\h"><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:t xml:space="preserve">1</w:t></w:r></w:fldSimple>',
    ]);
  });

  it("fits a picture between the margins with its caption as its description", async () => {
    const file = await word({
      parts: [{ heading: "One", scenes: [scene("![Pier](image:abc)")] }],
      pictures: new Map([["abc", await picture()]]),
    });
    const extent = /<wp:extent cx="(\d+)" cy="(\d+)"/.exec(
      file["word/document.xml"]!,
    );

    expect(Object.keys(file)).toContain("word/media/image1.png");
    expect(file["word/document.xml"]).toContain('descr="Pier"');
    // 6.27 inches, the width of A4 between one-inch margins, at 2:1.
    expect(Number(extent![1]) / 914_400).toBeCloseTo(6.27, 1);
    expect(Number(extent![2]) / 914_400).toBeCloseTo(3.13, 1);
  });

  it("marks right-to-left paragraphs and the runs in them, but not the other language's", async () => {
    const { "word/document.xml": document } = await word({
      language: "he",
      parts: [{ heading: "גאות", scenes: [scene("היא ספרה Mira פנסים.")] }],
    });
    const body = /<w:p>(?:(?!<w:p>).)*BodyText.*?<\/w:p>/s.exec(document!)![0];

    expect(body).toMatch(/<w:bidi\/>/);
    expect(
      [...body.matchAll(/<w:r>(.*?)<\/w:r>/gs)].map(([, run]) => [
        /<w:t [^>]*>([^<]*)</.exec(run!)![1],
        run!.includes("<w:rtl/>"),
      ]),
    ).toEqual([
      ["היא ספרה ", true],
      ["Mira", false],
      [" פנסים.", true],
    ]);
  });

  it("writes a table wider than Word can open as paragraphs", async () => {
    const row = (cell: string) => `|${`${cell}|`.repeat(64)}`;
    const { "word/document.xml": document } = await word({
      parts: [
        {
          heading: "One",
          scenes: [scene([row("h"), row("-"), row("x")].join("\n"))],
        },
      ],
    });

    expect(document).not.toContain("<w:tbl>");
    expect(
      paragraphs(document!).filter(([, text]) => text === "x"),
    ).toHaveLength(64);
  });
});

describe("epubFile", () => {
  it("starts with its media type, uncompressed", () => {
    const file = strFromU8(epubFile(manuscript()), true);

    expect(file.slice(30, 58)).toBe("mimetypeapplication/epub+zip");
  });

  it("has a document for each part, listed in the contents and in reading order", () => {
    const file = epub({
      parts: [
        { heading: "Act 1: Ebb", scenes: [scene("Rain."), scene("Sun.")] },
        { heading: "Act 2: Flow", scenes: [scene("Wind.")] },
      ],
    });

    expect(Object.keys(file)).toEqual([
      "mimetype",
      "META-INF/container.xml",
      "OEBPS/content.opf",
      "OEBPS/nav.xhtml",
      "OEBPS/title.xhtml",
      "OEBPS/style.css",
      "OEBPS/part-1.xhtml",
      "OEBPS/part-2.xhtml",
    ]);
    expect(file["OEBPS/nav.xhtml"]).toContain(
      '<li><a href="part-1.xhtml">Act 1: Ebb</a></li>\n<li><a href="part-2.xhtml">Act 2: Flow</a></li>',
    );
    expect(
      [...file["OEBPS/content.opf"]!.matchAll(/idref="([^"]*)"/g)].map(
        (match) => match[1],
      ),
    ).toEqual(["title", "part-1", "part-2"]);
    expect(file["OEBPS/part-1.xhtml"]).toContain(
      "<h1>Act 1: Ebb</h1>\n<p>Rain.</p>\n<hr/>\n<p>Sun.</p>",
    );
  });

  it("names its title, language, typed author, and book, and no author when none is typed", () => {
    const named = epub()["OEBPS/content.opf"];

    expect(named).toContain("<dc:title>The Last Ferry</dc:title>");
    expect(named).toContain("<dc:language>en-GB</dc:language>");
    expect(named).toContain("<dc:creator>Ana Pereira</dc:creator>");
    expect(named).toContain("urn:uuid:0f0e0d0c-0b0a-8908-a706-050403020100");
    expect(epub({ author: "" })["OEBPS/content.opf"]).not.toContain(
      "dc:creator",
    );
  });

  it("numbers a part's notes and links each to its place in the text and back", () => {
    const page = epub({
      parts: [{ heading: "One", scenes: [scene("A[^n].\n\n[^n]: See it.")] }],
    })["OEBPS/part-1.xhtml"];

    expect(page).toContain(
      '<p>A<a epub:type="noteref" role="doc-noteref" href="#note-1" id="note-1-ref"><sup>1</sup></a>.</p>',
    );
    expect(page).toContain(
      '<aside epub:type="footnote" role="doc-footnote" id="note-1"><a href="#note-1-ref" role="doc-backlink">1.</a><p>See it.</p></aside>',
    );
  });

  it("writes a note once, with a link from each place that refers to it", () => {
    const page = epub({
      parts: [
        { heading: "One", scenes: [scene("A[^n] b[^n].\n\n[^n]: See it.")] },
      ],
    })["OEBPS/part-1.xhtml"];

    expect(page!.match(/<aside/g)).toHaveLength(1);
    expect(
      [...page!.matchAll(/href="#note-1" id="([^"]*)"/g)].map(
        (match) => match[1],
      ),
    ).toEqual(["note-1-ref", "note-1-ref-2"]);
  });

  it("holds only the pictures its text shows", async () => {
    const file = epub({
      parts: [
        {
          heading: "One",
          scenes: [scene("![Pier](image:abc) ![Gone](image:gone)")],
        },
      ],
      pictures: new Map([
        ["abc", await picture()],
        ["unused", await picture()],
      ]),
    });

    expect(
      Object.keys(file).filter((path) => path.includes("picture")),
    ).toEqual(["OEBPS/picture-1.png"]);
    expect(file["OEBPS/part-1.xhtml"]).toContain(
      '<p><img src="picture-1.png" alt="Pier"/> Gone</p>',
    );
  });

  it("turns its pages from right to left for a right-to-left language", () => {
    const file = epub({
      language: "ar",
      parts: [{ heading: "المد", scenes: [scene("مطر.\n\nEnglish.")] }],
    });

    expect(file["OEBPS/content.opf"]).toContain(
      'page-progression-direction="rtl"',
    );
    expect(file["OEBPS/part-1.xhtml"]).toContain(
      '<p>مطر.</p>\n<p dir="ltr">English.</p>',
    );
  });
});

describe("text that tries to be more than text", () => {
  const hostile = '</w:t></p>&amp;<script>x</script>]]> "quoted"';
  const changes = {
    title: hostile,
    author: hostile,
    parts: [{ heading: hostile, scenes: [scene(`a \`${hostile}\` b`)] }],
  };
  // The words as XML writes them, with either way to write a quote.
  const written =
    /&lt;\/w:t&gt;&lt;\/p&gt;&amp;amp;&lt;script&gt;x&lt;\/script&gt;\]\]&gt; (?:"|&quot;)quoted/;

  it("is written as words in every place of a Word file", async () => {
    const file = await word(changes);

    for (const part of ["word/document.xml", "docProps/core.xml"])
      expect(file[part]).toMatch(written);
    expect(Object.values(file).join()).not.toContain("<script");
  });

  it("is written as words in every place of an EPUB", () => {
    const file = epub(changes);

    for (const part of [
      "content.opf",
      "nav.xhtml",
      "title.xhtml",
      "part-1.xhtml",
    ])
      expect(file[`OEBPS/${part}`]).toMatch(written);
    expect(Object.values(file).join()).not.toContain("<script");
  });
});

describe("xmlSafe", () => {
  it("removes what XML forbids and keeps every script, emoji, and line break", () => {
    expect(
      xmlSafe("a\u0000b\u0008c\ufffed\uffffe\ud800f\n\tмир 世界 🌊 שָׁלוֹם"),
    ).toBe("abcdef\n\tмир 世界 🌊 שָׁלוֹם");
  });

  it("writes every line ending the same way", () => {
    expect(xmlSafe("a\r\nb\rc\n\r\nd")).toBe("a\nb\nc\n\nd");
  });
});

describe("directionRuns", () => {
  it("gives marks at the edge of a phrase to the paragraph, and vowel marks to their word", () => {
    expect(directionRuns("He said שָׁלוֹם רב, twice.", false)).toEqual([
      { text: "He said ", rightToLeft: false },
      { text: "שָׁלוֹם רב", rightToLeft: true },
      { text: ", twice.", rightToLeft: false },
    ]);
    expect(directionRuns("كتابٌ", false)).toEqual([
      { text: "كتابٌ", rightToLeft: true },
    ]);
  });
});

describe("the standard layout's small print", () => {
  it("rounds the word count", () => {
    expect([1, 42, 1234, 82_341].map(aboutWords)).toEqual([
      "About 1 word",
      "About 42 words",
      "About 1,200 words",
      "About 82,000 words",
    ]);
  });

  it("cuts a long title between words", () => {
    expect(shortTitle("The Last Ferry")).toBe("The Last Ferry");
    expect(
      shortTitle("The Long and Winding Account of the Last Ferry to Saltmere"),
    ).toBe("The Long and Winding Account of the Last");
    expect(shortTitle("世".repeat(50))).toBe("世".repeat(40));
  });
});

describe("buildManuscript", () => {
  const job = (text: string) => ({
    format: "epub" as const,
    layout: "plain" as const,
    manuscript: manuscript({
      parts: [{ heading: "One", scenes: [scene(text)] }],
    }),
  });
  const options = { limitMs: 60_000, signal: new AbortController().signal };

  it("makes the same file in its own thread, pictures included", async () => {
    const withPicture = job("![Pier](image:abc)");
    withPicture.manuscript.pictures = new Map([["abc", await picture()]]);

    const built = await buildManuscript(withPicture, options);

    expect(files(built)).toEqual(files(epubFile(withPicture.manuscript)));
  }, 60_000);

  it("stops at the time limit", async () => {
    await expect(
      buildManuscript(job("word ".repeat(100_000)), { ...options, limitMs: 1 }),
    ).rejects.toEqual(new ManuscriptTooLarge("time"));
  });

  it("stops when nobody waits for the file any more", async () => {
    const gone = new AbortController();
    const built = buildManuscript(job("word"), {
      ...options,
      signal: gone.signal,
    });
    gone.abort();

    await expect(built).rejects.toBeInstanceOf(ManuscriptAborted);
  });

  it.each([
    [
      "an address that very many links share",
      `[a]: https://example.com/${"x".repeat(10_000)}\n\n${"[a] ".repeat(20_000)}`,
    ],
    [
      "a table whose rows are nearly empty",
      `${"|a".repeat(1000)}|\n${"|-".repeat(1000)}|\n${"|b|\n".repeat(1000)}`,
    ],
  ])(
    "refuses a short text that makes a huge file: %s",
    async (_, text) => {
      await expect(buildManuscript(job(text), options)).rejects.toEqual(
        new ManuscriptTooLarge("size"),
      );
    },
    60_000,
  );

  it("refuses text nested deeper than it can follow", async () => {
    await expect(
      buildManuscript(job(`${">".repeat(20_000)} deep`), options),
    ).rejects.toBeInstanceOf(ManuscriptTooLarge);
  }, 60_000);
});
