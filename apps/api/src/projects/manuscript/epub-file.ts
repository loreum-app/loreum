import { strToU8, zipSync, type Zippable } from "fflate";
import {
  isRightToLeft,
  isRightToLeftLanguage,
  linkRuns,
  plainText,
  WrittenSize,
  type Block,
  type Inline,
  type Manuscript,
  type TableAlign,
} from "./manuscript";
import { readScene } from "./markdown-blocks";

const MEDIA_TYPES = { jpg: "image/jpeg", png: "image/png" };

const STYLE = `body { line-height: 1.5; margin: 0 5%; }
h1 { text-align: center; margin: 3em 0 2em; page-break-before: always; break-before: page; }
h2, h3, h4, h5, h6 { margin: 1.5em 0 0.5em; }
p { margin: 0; text-indent: 1.5em; }
h1 + p, h2 + p, h3 + p, hr + p, li p, td p, th p, aside p { text-indent: 0; }
hr { border: 0; border-top: 1px solid; width: 20%; margin: 1.5em auto; }
blockquote { margin: 1em 2em; }
blockquote p { text-indent: 0; margin-bottom: 0.5em; }
pre { white-space: pre-wrap; margin: 1em 0; }
table { border-collapse: collapse; margin: 1em auto; }
th, td { border: 1px solid; padding: 0.3em 0.6em; vertical-align: top; }
img { max-width: 100%; }
p.picture { text-align: center; text-indent: 0; margin: 1em 0; }
aside { font-size: 0.9em; margin-top: 1em; }
.left { text-align: left; }
.center { text-align: center; }
.right { text-align: right; }
.title-page { text-align: center; margin-top: 25%; }
.title-page h1 { margin: 0 0 1em; page-break-before: auto; break-before: auto; }
.title-page p { text-indent: 0; }
`;

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

/** The manuscript as an EPUB 3 file, with one document for each part. */
export function epubFile(manuscript: Manuscript): Uint8Array {
  const book = new Book(manuscript);
  const parts = manuscript.parts.map((part, index) => ({
    file: `part-${index + 1}.xhtml`,
    heading: part.heading,
    page: book.part(part),
  }));
  const pictures = [...book.pictureFiles].map(([id, file]) => ({
    file,
    picture: manuscript.pictures.get(id)!,
  }));
  // The format's rule: this file comes first and isn't compressed.
  const files: Zippable = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(CONTAINER),
    "OEBPS/content.opf": strToU8(
      packageDocument(
        manuscript,
        parts.map((part) => part.file),
        pictures.map(({ file, picture }) => ({
          file,
          mediaType: MEDIA_TYPES[picture.type],
        })),
      ),
    ),
    "OEBPS/nav.xhtml": strToU8(book.contents(parts)),
    "OEBPS/title.xhtml": strToU8(book.titlePage()),
    "OEBPS/style.css": strToU8(STYLE),
  };
  for (const { file, page } of parts) files[`OEBPS/${file}`] = strToU8(page);
  for (const { file, picture } of pictures)
    files[`OEBPS/${file}`] = [picture.data, { level: 0 }];
  return zipSync(files, { mtime: manuscript.createdAt });
}

const escaped = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function packageDocument(
  { title, author, language, identifier, createdAt }: Manuscript,
  parts: string[],
  pictures: { file: string; mediaType: string }[],
): string {
  const direction = isRightToLeftLanguage(language) ? "rtl" : "ltr";
  const modified = createdAt.toISOString().replace(/\.\d+Z$/, "Z");
  const items = [
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="style" href="style.css" media-type="text/css"/>`,
    `<item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>`,
    ...parts.map(
      (file, i) =>
        `<item id="part-${i + 1}" href="${file}" media-type="application/xhtml+xml"/>`,
    ),
    ...pictures.map(
      ({ file, mediaType }, i) =>
        `<item id="picture-${i + 1}" href="${file}" media-type="${mediaType}"/>`,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${language}" dir="${direction}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">urn:uuid:${identifier}</dc:identifier>
    <dc:title>${escaped(title)}</dc:title>
    <dc:language>${language}</dc:language>
${author ? `    <dc:creator>${escaped(author)}</dc:creator>\n` : ""}    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    ${items.join("\n    ")}
  </manifest>
  <spine page-progression-direction="${direction}">
    ${["title", ...parts.map((_, i) => `part-${i + 1}`)]
      .map((id) => `<itemref idref="${id}"/>`)
      .join("\n    ")}
  </spine>
</package>
`;
}

/** A note of the scene being written. */
interface SceneNote {
  blocks: Block[];
  /** Its number in the part, once it is written. */
  number?: number;
  references: number;
}

class Book {
  /** The file of each picture the text shows, by image id. */
  readonly pictureFiles = new Map<string, string>();
  private readonly rightToLeft: boolean;
  /** The notes of the part being written, in order. */
  private notes: string[] = [];
  private readonly size = new WrittenSize();

  constructor(private readonly manuscript: Manuscript) {
    this.rightToLeft = isRightToLeftLanguage(manuscript.language);
  }

  contents(parts: { file: string; heading: string }[]): string {
    const { title } = this.manuscript;
    return this.page(
      title,
      `<nav epub:type="toc" role="doc-toc" id="toc">
<h1${this.direction(title)}>${escaped(title)}</h1>
<ol>
${parts.map(({ file, heading }) => `<li${this.direction(heading)}><a href="${file}">${escaped(heading)}</a></li>`).join("\n")}
</ol>
</nav>`,
    );
  }

  titlePage(): string {
    const { title, author } = this.manuscript;
    return this.page(
      title,
      `<section class="title-page" epub:type="titlepage">
<h1${this.direction(title)}>${escaped(title)}</h1>
${author ? `<p${this.direction(author)}>${escaped(author)}</p>\n` : ""}</section>`,
    );
  }

  part({ heading, scenes }: Manuscript["parts"][number]): string {
    this.notes = [];
    const text = scenes
      .map((scene) => {
        const { blocks, notes } = readScene(scene, this.size);
        return this.blocks(
          blocks,
          notes.map((note) => ({ blocks: note, references: 0 })),
        );
      })
      .join("\n<hr/>\n");
    return this.page(
      heading,
      `<section epub:type="chapter" role="doc-chapter">
<h1${this.direction(heading)}>${escaped(heading)}</h1>
${text}
${this.notes.join("\n")}
</section>`,
    );
  }

  private page(title: string, body: string): string {
    const { language } = this.manuscript;
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${language}" xml:lang="${language}" dir="${this.rightToLeft ? "rtl" : "ltr"}">
<head>
<title>${escaped(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${body}
</body>
</html>
`;
  }

  /** The attribute for text that runs against the book's direction. */
  private direction(text: string): string {
    const rightToLeft = isRightToLeft(text) ?? this.rightToLeft;
    return rightToLeft === this.rightToLeft
      ? ""
      : ` dir="${rightToLeft ? "rtl" : "ltr"}"`;
  }

  private blocks(
    blocks: readonly Block[],
    notes: readonly SceneNote[],
  ): string {
    return blocks.map((block) => this.block(block, notes)).join("\n");
  }

  private block(block: Block, notes: readonly SceneNote[]): string {
    switch (block.kind) {
      case "paragraph": {
        const { content } = block;
        const picture = content.every(
          (node) =>
            node.kind === "picture" && this.manuscript.pictures.has(node.id),
        );
        return `<p${picture ? ' class="picture"' : ""}${this.direction(plainText(content))}>${this.inline(content, notes)}</p>`;
      }
      case "heading": {
        // The part's own heading is above the text's.
        const name = `h${Math.min(block.level + 1, 6)}`;
        return `<${name}${this.direction(plainText(block.content))}>${this.inline(block.content, notes)}</${name}>`;
      }
      case "rule":
        return "<hr/>";
      case "code":
        return `<pre dir="ltr"><code>${escaped(block.text)}</code></pre>`;
      case "quote":
        return `<blockquote>${this.blocks(block.blocks, notes)}</blockquote>`;
      case "list": {
        const name = block.ordered ? "ol" : "ul";
        const start =
          block.ordered && block.start !== 1 ? ` start="${block.start}"` : "";
        const items = block.items.map(
          (item) => `<li>${this.blocks(item, notes)}</li>`,
        );
        return `<${name}${start}>${items.join("\n")}</${name}>`;
      }
      case "table":
        return this.table(block, notes);
    }
  }

  private table(
    { align, rows }: Extract<Block, { kind: "table" }>,
    notes: readonly SceneNote[],
  ): string {
    const columns = Math.max(...rows.map((row) => row.length));
    const row = (cells: Inline[][], name: "th" | "td") =>
      `<tr>${Array.from({ length: columns }, (_, column) => {
        const cell = cells[column] ?? [];
        return `<${name}${alignment(align[column])}${this.direction(plainText(cell))}>${this.inline(cell, notes)}</${name}>`;
      }).join("")}</tr>`;
    const [head, ...body] = rows;
    return `<table>
<thead>${row(head ?? [], "th")}</thead>
${body.length ? `<tbody>${body.map((cells) => row(cells, "td")).join("\n")}</tbody>\n` : ""}</table>`;
  }

  private inline(
    content: readonly Inline[],
    notes: readonly SceneNote[],
  ): string {
    return linkRuns(content)
      .map(({ href, content }) => {
        const text = content.map((node) => this.node(node, notes)).join("");
        return href ? `<a href="${escaped(href)}">${text}</a>` : text;
      })
      .join("");
  }

  private node(node: Inline, notes: readonly SceneNote[]): string {
    switch (node.kind) {
      case "text": {
        let text = escaped(node.text);
        if (node.code) text = `<code>${text}</code>`;
        if (node.strike) text = `<del>${text}</del>`;
        if (node.italic) text = `<em>${text}</em>`;
        if (node.bold) text = `<strong>${text}</strong>`;
        return text;
      }
      case "break":
        return "<br/>";
      case "picture": {
        const picture = this.manuscript.pictures.get(node.id);
        if (!picture) return escaped(node.caption);
        let file = this.pictureFiles.get(node.id);
        if (!file) {
          file = `picture-${this.pictureFiles.size + 1}.${picture.type}`;
          this.pictureFiles.set(node.id, file);
        }
        return `<img src="${file}" alt="${escaped(node.caption)}"/>`;
      }
      case "note":
        return this.noteReference(notes[node.index]!);
    }
  }

  /** Refers to a note, which the first time is added to the part's end. */
  private noteReference(note: SceneNote): string {
    const number = (note.number ??= this.addNote(note));
    note.references += 1;
    const id = `note-${number}`;
    const place = note.references > 1 ? `-${note.references}` : "";
    return `<a epub:type="noteref" role="doc-noteref" href="#${id}" id="${id}-ref${place}"><sup>${number}</sup></a>`;
  }

  private addNote({ blocks }: SceneNote): number {
    const number = this.notes.length + 1;
    const id = `note-${number}`;
    const back = `<a href="#${id}-ref" role="doc-backlink">${number}.</a>`;
    // Notes refer to no other notes.
    this.notes.push(
      `<aside epub:type="footnote" role="doc-footnote" id="${id}">${back}${this.blocks(blocks, [])}</aside>`,
    );
    return number;
  }
}

const alignment = (align: TableAlign | undefined) =>
  align ? ` class="${align}"` : "";
