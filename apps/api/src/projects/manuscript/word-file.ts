import {
  AlignmentType,
  Bookmark,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  Header,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  SimpleField,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
  type INumberingOptions,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from "docx";
import {
  directionRuns,
  isRightToLeft,
  isRightToLeftLanguage,
  linkRuns,
  plainText,
  WrittenSize,
  type Block,
  type Inline,
  type Manuscript,
  type ManuscriptLayout,
  type TableAlign,
} from "./manuscript";
import { readScene } from "./markdown-blocks";

/** Twentieths of a point, the format's unit of length. */
const INCH = 1440;
const MARGIN = INCH;
const LIST_INDENT = INCH / 4;
/** The deepest level the format has for lists; deeper ones stay at it. */
const MAX_LEVEL = 8;
/** Word numbers lists no higher; higher numbers are written as words. */
const MAX_NUMBER = 32_767;
/** Word can't open a table with more columns. */
const MAX_COLUMNS = 63;
/** The library measures pictures in pixels, 96 to the inch. */
const PIXELS_PER_INCH = 96;
const MAX_PICTURE_HEIGHT_INCHES = 7;
const SHORT_TITLE_LENGTH = 40;

const LETTER = { width: 12240, height: 15840 };
const A4 = { width: 11906, height: 16838 };
/** The countries and territories that print on US Letter paper. */
const LETTER_REGIONS = new Set(
  "US CA MX PH CL CO VE CR GT SV NI PA DO PR".split(" "),
);

const BULLETS = "bullets";
const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];
const ALIGNMENTS = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
};

/** What a layout changes. */
interface LayoutRules {
  font: string;
  /** In half points. */
  size: number;
  /** In 240ths of a line. */
  line: number;
  firstLine: number;
  spaceAfter: number;
  sceneBreak: string;
}

const LAYOUTS: Record<ManuscriptLayout, LayoutRules> = {
  standard: {
    font: "Times New Roman",
    size: 24,
    line: 480,
    firstLine: INCH / 2,
    spaceAfter: 0,
    sceneBreak: "#",
  },
  plain: {
    font: "Georgia",
    size: 22,
    line: 300,
    firstLine: 0,
    spaceAfter: 160,
    sceneBreak: "* * *",
  },
};

/** The manuscript as a .docx file. */
export function wordFile(
  manuscript: Manuscript,
  layout: ManuscriptLayout,
): Promise<Buffer> {
  return Packer.toBuffer(new WordWriter(manuscript, layout).document());
}

/** Where a block is: how far in, and in which of the styles. */
interface Place {
  indent: number;
  /** How many lists it is in. */
  depth: number;
  style: string;
  /** Numbers or bullets the next paragraph, once. */
  marker?: { reference: string; level: number; instance: number };
}

class WordWriter {
  private readonly rules: LayoutRules;
  private readonly page: { width: number; height: number };
  private readonly rightToLeft: boolean;
  private readonly numbering: INumberingOptions["config"][number][] = [
    {
      reference: BULLETS,
      levels: Array.from({ length: MAX_LEVEL + 1 }, (_, level) => ({
        level,
        format: LevelFormat.BULLET,
        text: ["•", "◦", "▪"][level % 3],
        alignment: AlignmentType.START,
      })),
    },
  ];
  private readonly footnotes: Record<
    string,
    { children: (Paragraph | Table)[] }
  > = {};
  private footnoteCount = 0;
  /** The notes of the scene being written; none inside a note. */
  private notes: Block[][] = [];
  /** The numbers of those already written, by their place in `notes`. */
  private noteNumbers = new Map<number, number>();
  private readonly size = new WrittenSize();

  constructor(
    private readonly manuscript: Manuscript,
    private readonly layout: ManuscriptLayout,
  ) {
    this.rules = LAYOUTS[layout];
    this.page = usesLetterPaper(manuscript.language) ? LETTER : A4;
    this.rightToLeft = isRightToLeftLanguage(manuscript.language);
  }

  document(): Document {
    const { title, author, language } = this.manuscript;
    const text = this.manuscript.parts.flatMap((part, index) =>
      this.part(part, index > 0),
    );
    const page = {
      size: this.page,
      margin: { top: MARGIN, right: MARGIN, bottom: MARGIN, left: MARGIN },
    };
    const standard = this.layout === "standard";
    return new Document({
      title,
      // The library writes a name of its own when these are left out.
      creator: author,
      lastModifiedBy: author,
      styles: this.styles(language),
      numbering: { config: this.numbering },
      footnotes: this.footnotes,
      sections: [
        {
          properties: { page },
          children: this.titlePage(),
        },
        {
          properties: { page: { ...page, pageNumbers: { start: 1 } } },
          ...(standard
            ? { headers: { default: this.header() } }
            : { footers: { default: this.footer() } }),
          children: text,
        },
      ],
    });
  }

  private styles(language: string) {
    const { font, size, line, firstLine, spaceAfter } = this.rules;
    const single = { line: 240, lineRule: LineRuleType.AUTO };
    const heading = (headingSize: number, before: number) => ({
      run: { size: headingSize, bold: true, color: "000000", font },
      paragraph: {
        spacing: { ...single, before, after: 240 },
        keepNext: true,
      },
    });
    const standard = this.layout === "standard";
    const part = heading(standard ? size : 36, standard ? INCH * 2 : INCH);
    return {
      default: {
        document: {
          run: {
            font: { ascii: font, hAnsi: font, cs: "Times New Roman" },
            size,
            language: {
              value: language,
              eastAsia: language,
              bidirectional: language,
            },
          },
        },
        title: {
          run: { size: standard ? size : 52, bold: true, font },
          paragraph: {
            alignment: AlignmentType.CENTER,
            spacing: { ...single, before: INCH * 3, after: 240 },
          },
        },
        heading1: {
          ...part,
          paragraph: { ...part.paragraph, alignment: AlignmentType.CENTER },
        },
        heading2: heading(standard ? size : 30, 360),
        heading3: heading(standard ? size : 26, 300),
        heading4: heading(size, 240),
        heading5: heading(size, 240),
        heading6: heading(size, 240),
      },
      paragraphStyles: [
        {
          id: "BodyText",
          name: "Body Text",
          basedOn: "Normal",
          quickFormat: true,
          paragraph: {
            indent: { firstLine },
            spacing: { line, lineRule: LineRuleType.AUTO, after: spaceAfter },
          },
        },
        {
          id: "Quote",
          name: "Quote",
          basedOn: "Normal",
          quickFormat: true,
          paragraph: {
            spacing: { line, lineRule: LineRuleType.AUTO, after: spaceAfter },
          },
        },
        {
          id: "ManuscriptList",
          name: "Manuscript List",
          basedOn: "Normal",
          paragraph: {
            spacing: {
              line,
              lineRule: LineRuleType.AUTO,
              after: spaceAfter / 2,
            },
          },
        },
        {
          id: "SceneBreak",
          name: "Scene Break",
          basedOn: "Normal",
          paragraph: {
            alignment: AlignmentType.CENTER,
            spacing: { line, lineRule: LineRuleType.AUTO, after: spaceAfter },
          },
        },
        {
          id: "Code",
          name: "Code",
          basedOn: "Normal",
          run: { font: "Courier New", size: 20 },
          paragraph: { spacing: { ...single, after: 240 } },
        },
        {
          id: "TableText",
          name: "Table Text",
          basedOn: "Normal",
          paragraph: { spacing: { ...single, before: 40, after: 40 } },
        },
        {
          id: "NoteText",
          name: "Note Text",
          basedOn: "Normal",
          run: { size: 20 },
          paragraph: { spacing: single },
        },
      ],
    };
  }

  private titlePage(): Paragraph[] {
    const { title, author, language, wordCount } = this.manuscript;
    const lines: Paragraph[] = [];
    // The one line of English in the file, so only an English one has it.
    if (this.layout === "standard" && /^en\b/i.test(language))
      lines.push(
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          children: [new TextRun(aboutWords(wordCount))],
        }),
      );
    lines.push(this.line(title, { style: "Title" }));
    if (author)
      lines.push(this.line(author, { alignment: AlignmentType.CENTER }));
    return lines;
  }

  private header(): Header {
    const { title, author, language } = this.manuscript;
    const name = shortTitle(title).toLocaleUpperCase(language);
    return new Header({
      children: [
        new Paragraph({
          alignment: AlignmentType.END,
          bidirectional: this.rightToLeft,
          children: [
            ...this.runs(
              `${author ? `${author} / ` : ""}${name} / `,
              this.rightToLeft,
            ),
            new TextRun({ children: [PageNumber.CURRENT] }),
          ],
        }),
      ],
    });
  }

  private footer(): Footer {
    return new Footer({
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ children: [PageNumber.CURRENT] })],
        }),
      ],
    });
  }

  private part(
    { heading, scenes }: Manuscript["parts"][number],
    newPage: boolean,
  ): (Paragraph | Table)[] {
    return [
      this.line(heading, {
        heading: HeadingLevel.HEADING_1,
        pageBreakBefore: newPage,
      }),
      ...scenes.flatMap((scene, index) => {
        const { blocks, notes } = readScene(scene, this.size);
        this.notes = notes;
        this.noteNumbers.clear();
        return [
          ...(index ? [this.sceneBreak()] : []),
          ...this.blocks(blocks, { indent: 0, depth: 0, style: "BodyText" }),
        ];
      }),
    ];
  }

  private sceneBreak(): Paragraph {
    return new Paragraph({
      style: "SceneBreak",
      children: [new TextRun(this.rules.sceneBreak)],
    });
  }

  /** A paragraph of plain words, in the direction they are written. */
  private line(text: string, options: IParagraphOptions): Paragraph {
    const bidirectional = isRightToLeft(text) ?? this.rightToLeft;
    return new Paragraph({
      ...options,
      bidirectional,
      children: this.runs(text, bidirectional),
    });
  }

  private blocks(blocks: readonly Block[], place: Place) {
    return blocks.flatMap((block) => {
      const written = this.block(block, place);
      // Only a list item's first paragraph has its number.
      place = { ...place, marker: undefined };
      return written;
    });
  }

  private block(block: Block, place: Place): (Paragraph | Table)[] {
    switch (block.kind) {
      case "paragraph":
        return [this.paragraph(block.content, place)];
      case "heading":
        return [
          this.paragraph(block.content, place, {
            // The parts' headings are above the text's own.
            heading: HEADINGS[Math.min(block.level, HEADINGS.length - 1)],
          }),
        ];
      case "rule":
        return [...this.markerLine(place), this.sceneBreak()];
      case "code":
        return [
          ...this.markerLine(place),
          new Paragraph({
            style: "Code",
            indent: { start: place.indent },
            children: block.text
              .replaceAll("\t", "    ")
              .split("\n")
              .map((text, i) => new TextRun({ text, break: i ? 1 : 0 })),
          }),
        ];
      case "quote":
        return [
          ...this.markerLine(place),
          ...this.blocks(block.blocks, {
            ...place,
            marker: undefined,
            indent: this.indented(place.indent, INCH / 2),
            style: "Quote",
          }),
        ];
      case "list":
        return [...this.markerLine(place), ...this.list(block, place)];
      case "table":
        return [...this.markerLine(place), ...this.table(block, place)];
    }
  }

  /** The number of a list item that starts with something else than text. */
  private markerLine(place: Place): Paragraph[] {
    return place.marker ? [this.paragraph([], place)] : [];
  }

  private paragraph(
    content: readonly Inline[],
    place: Place,
    options: IParagraphOptions = {},
  ): Paragraph {
    const bidirectional = isRightToLeft(plainText(content)) ?? this.rightToLeft;
    const picture =
      content.length > 0 && content.every((node) => this.showsPicture(node));
    const { marker, indent } = place;
    return new Paragraph({
      ...(options.heading ? {} : { style: place.style }),
      ...(marker
        ? { numbering: marker, indent: { start: indent, hanging: LIST_INDENT } }
        : indent
          ? { indent: { start: indent, firstLine: 0 } }
          : {}),
      ...(picture && !indent
        ? { alignment: AlignmentType.CENTER, indent: { firstLine: 0 } }
        : {}),
      ...options,
      bidirectional,
      children: this.inline(content, bidirectional, indent),
    });
  }

  private list(
    { ordered, start, items }: Extract<Block, { kind: "list" }>,
    place: Place,
  ): (Paragraph | Table)[] {
    if (ordered && start + items.length > MAX_NUMBER)
      return items.flatMap((item, index) =>
        this.blocks(startingWith(`${start + index}. `, item), {
          ...place,
          depth: place.depth + 1,
        }),
      );
    const level = Math.min(place.depth, MAX_LEVEL);
    let reference = BULLETS;
    if (ordered) {
      // A definition of its own keeps a list from going on with the numbers
      // of an earlier one.
      reference = `numbers-${this.numbering.length}`;
      this.numbering.push({
        reference,
        levels: [
          {
            level,
            format: LevelFormat.DECIMAL,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            start,
          },
        ],
      });
    }
    return items.flatMap((item) => {
      const inItem: Place = {
        indent: this.indented(place.indent, LIST_INDENT * 2),
        depth: place.depth + 1,
        style: place.style === "NoteText" ? "NoteText" : "ManuscriptList",
        marker: { reference, level, instance: 0 },
      };
      return item.length ? this.blocks(item, inItem) : this.markerLine(inItem);
    });
  }

  private table(
    { align, rows }: Extract<Block, { kind: "table" }>,
    place: Place,
  ): (Paragraph | Table)[] {
    const columns = Math.max(...rows.map((row) => row.length));
    if (columns > MAX_COLUMNS)
      return rows.flatMap((row) =>
        row.map((cell) => this.paragraph(cell, place)),
      );
    const width = Math.floor((this.textWidth() - place.indent) / columns);
    const cell = (content: readonly Inline[], column: number) =>
      new TableCell({
        width: { size: width, type: WidthType.DXA },
        children: [
          this.paragraph(
            content,
            { indent: 0, depth: 0, style: "TableText" },
            this.cellAlignment(align[column]),
          ),
        ],
      });
    return [
      new Table({
        layout: TableLayoutType.FIXED,
        visuallyRightToLeft: this.rightToLeft,
        width: { size: width * columns, type: WidthType.DXA },
        indent: { size: place.indent, type: WidthType.DXA },
        margins: { left: 80, right: 80 },
        columnWidths: Array.from({ length: columns }, () => width),
        rows: rows.map(
          (row, index) =>
            new TableRow({
              tableHeader: index === 0,
              children: Array.from({ length: columns }, (_, column) =>
                cell(
                  index === 0 ? inBold(row[column] ?? []) : (row[column] ?? []),
                  column,
                ),
              ),
            }),
        ),
      }),
      // Word joins two tables with nothing between them.
      new Paragraph({ style: "TableText", children: [] }),
    ];
  }

  private cellAlignment(align: TableAlign | undefined): IParagraphOptions {
    return align ? { alignment: ALIGNMENTS[align] } : {};
  }

  private inline(
    content: readonly Inline[],
    rightToLeft: boolean,
    indent: number,
  ): ParagraphChild[] {
    return linkRuns(content).flatMap(({ href, content }) => {
      const children = content.flatMap((node): ParagraphChild[] => {
        switch (node.kind) {
          case "text":
            return this.runs(node.text, rightToLeft, {
              bold: node.bold,
              italics: node.italic,
              strike: node.strike,
              ...(node.code ? { font: "Courier New" } : {}),
              ...(href ? { style: "Hyperlink" } : {}),
            });
          case "break":
            return [new TextRun({ break: 1 })];
          case "picture":
            return this.picture(node, rightToLeft, indent);
          case "note":
            return [this.noteReference(node.index)];
        }
      });
      return href
        ? [new ExternalHyperlink({ link: href, children })]
        : children;
    });
  }

  private showsPicture(node: Inline) {
    return node.kind === "picture" && this.manuscript.pictures.has(node.id);
  }

  private picture(
    { id, caption }: Extract<Inline, { kind: "picture" }>,
    rightToLeft: boolean,
    indent: number,
  ): ParagraphChild[] {
    const picture = this.manuscript.pictures.get(id);
    if (!picture) return caption ? this.runs(caption, rightToLeft) : [];
    const { type, data, width, height } = picture;
    const scale = Math.min(
      1,
      (((this.textWidth() - indent) / INCH) * PIXELS_PER_INCH) / width,
      (MAX_PICTURE_HEIGHT_INCHES * PIXELS_PER_INCH) / height,
    );
    return [
      new ImageRun({
        type,
        data,
        transformation: {
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)),
        },
        altText: { name: "Picture", description: caption },
      }),
    ];
  }

  /**
   * The number of a note, which is written the first time. Each of Word's
   * footnotes has one reference, so later ones are fields with its number.
   */
  private noteReference(index: number): ParagraphChild {
    const written = this.noteNumbers.get(index);
    if (written !== undefined) return new LaterNoteReference(written);
    const number = this.footnote(index);
    this.noteNumbers.set(index, number);
    return new Bookmark({
      id: noteBookmark(number),
      children: [new FootnoteReferenceRun(number)],
    });
  }

  /** Adds a note and returns its number. */
  private footnote(index: number): number {
    const id = (this.footnoteCount += 1);
    // Word writes the note's number before it, without a space.
    const note = startingWith(" ", this.notes[index] ?? []);
    const blocks = this.blocks(note, {
      indent: 0,
      depth: 0,
      style: "NoteText",
    });
    this.footnotes[id] = { children: blocks };
    return id;
  }

  /**
   * Text as runs of one direction each: Word uses a run's own direction to
   * order its words and choose its font.
   */
  private runs(
    text: string,
    rightToLeft: boolean,
    options: IRunOptions = {},
  ): TextRun[] {
    return directionRuns(text, rightToLeft).map(
      (run) =>
        new TextRun({
          ...options,
          text: run.text,
          ...(run.rightToLeft ? { rightToLeft: true } : {}),
        }),
    );
  }

  private textWidth() {
    return this.page.width - 2 * MARGIN;
  }

  /** Further in, but never past the middle of the page. */
  private indented(indent: number, by: number) {
    return Math.min(indent + by, Math.floor(this.textWidth() / 2));
  }
}

/** Word hides a bookmark whose name starts with "_". */
const noteBookmark = (number: number) => `_RefNote${number}`;

/** The number of a footnote that has its reference elsewhere, as a link. */
class LaterNoteReference extends SimpleField {
  constructor(number: number) {
    super(`NOTEREF ${noteBookmark(number)} \\f \\h`);
    // The library's own way to add the number gives it no style.
    this.root.push(
      new TextRun({ text: String(number), style: "FootnoteReference" }),
    );
  }
}

/** The blocks with `text` before the words of the first. */
function startingWith(text: string, blocks: readonly Block[]): Block[] {
  const [first, ...rest] = blocks;
  const start: Inline = { kind: "text", text };
  return first?.kind === "paragraph"
    ? [{ ...first, content: [start, ...first.content] }, ...rest]
    : [{ kind: "paragraph", content: [start] }, ...blocks];
}

const inBold = (content: readonly Inline[]): Inline[] =>
  content.map((node) =>
    node.kind === "text" ? { ...node, bold: true } : node,
  );

function usesLetterPaper(language: string): boolean {
  const locale = new Intl.Locale(language);
  return locale.region
    ? LETTER_REGIONS.has(locale.region)
    : locale.language === "en";
}

/** "About 82,000 words", rounded as a standard manuscript's count is. */
export function aboutWords(count: number): string {
  const step = count >= 20_000 ? 1000 : count >= 100 ? 100 : 1;
  const rounded = Math.round(count / step) * step;
  return `About ${rounded.toLocaleString("en-US")} ${rounded === 1 ? "word" : "words"}`;
}

/** The title's first words, short enough for a header. */
export function shortTitle(title: string): string {
  const characters = [...title];
  if (characters.length <= SHORT_TITLE_LENGTH) return title;
  const start = characters.slice(0, SHORT_TITLE_LENGTH + 1).join("");
  const lastSpace = start.lastIndexOf(" ");
  return lastSpace > 0
    ? start.slice(0, lastSpace).trimEnd()
    : characters.slice(0, SHORT_TITLE_LENGTH).join("");
}
