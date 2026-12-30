import { parse as parseYaml } from "yaml";
import type { ImportKind } from "@loreum/types";
import { decodeText } from "../files/csv";
import {
  linkTo,
  pictureMark,
  proposedRecord,
  withoutMarks,
  type ProposedRecord,
} from "../proposal";
import { withoutComments } from "../text/hidden-parts";
import {
  isOnlyMark,
  markOfName,
  markOfProperty,
  markOfTitle,
} from "../text/hiding-words";
import type { FileTree, TreeFile } from "./file-tree";
import {
  extensionOf,
  tooManyRecords,
  Warnings,
  type FileProposal,
  type ReadOptions,
} from "./input";
import { found } from "./record-limits";
import { kindNamed, knownKind } from "./kinds";
import { nameKey, otherNamesOf, safeName } from "./names";
import { noteText, type NoteLinks } from "./note-text";
import { PathIndex } from "./path-index";
import { PictureShelf } from "./picture-shelf";

/** The most that one note's file may hold. */
const NOTE_MAX_BYTES = 2 * 1024 * 1024;

const NAME = /^(?:name|title)$/;
const OTHER_NAMES =
  /^(?:alias(?:es)?|other names?|aka|also known as|nicknames?)$/;
const TAGS = /^tags?$/;
const KIND = /^(?:type|kind|category|note type|template)$/;
const SUMMARY = /^(?:summary|description|excerpt|tagline|short description)$/;
const PICTURE =
  /^(?:image|picture|portrait|cover|banner|art|photo|thumbnail)s?$/;
/** Settings of the program that made the note, which say nothing about the world. */
const SETTINGS =
  /^(?:css ?class(?:es)?|permalink|position|created|updated|modified|date (?:created|modified|updated)|banner [xy]|obsidianuimode|kanban plugin|excalidraw.*)$/;

const BACKSTORY = /^(?:backstory|background|history|biography)$/i;
const NOTES = /^notes$/i;
/** Properties with words that authors write for themselves. */
const OWN_NOTES = /^(?:notes?|comments?|remarks?)$/;

interface Note {
  file: TreeFile;
  /** The file's name without its extension: what links in the vault use. */
  title: string;
  folder: string;
  key: string;
  front: [string, unknown][];
  /** The front matter, when it can't be read. */
  unread: string | null;
  body: string;
}

/** Reads Markdown notes: single files, or the folders of an Obsidian vault. */
export async function readVault(
  tree: FileTree,
  options: ReadOptions,
): Promise<FileProposal> {
  const warnings = new Warnings();
  const notes = await readNotes(tree, options, warnings);
  const shelf = new PictureShelf(tree, warnings);
  const finder = new NoteFinder(notes);
  const records = notes.map((note) => recordOf(note, finder, shelf, warnings));
  await shelf.fill(options.keepPicture);
  return found(records, warnings, shelf.pictures);
}

async function readNotes(
  tree: FileTree,
  options: ReadOptions,
  warnings: Warnings,
): Promise<Note[]> {
  const notes: Note[] = [];
  const others = new Map<string, number>();
  let templates = 0;
  for (const file of tree.files) {
    const extension = extensionOf(file.path);
    if (extension !== "md" && extension !== "markdown") {
      if (!PictureShelf.holds(file.path)) {
        others.set(extension, (others.get(extension) ?? 0) + 1);
      }
      continue;
    }
    const folders = file.path.split("/").slice(0, -1);
    if (folders.some((folder) => /^[_ ]*templates?$/i.test(folder))) {
      templates += 1;
      continue;
    }
    const bytes = await file.read(NOTE_MAX_BYTES);
    if (!bytes) {
      warnings.add(
        file.path,
        "This note is too long to import. Split it into smaller notes.",
      );
      continue;
    }
    const text = withoutMarks(decodeText(bytes)).replace(/\r\n?/g, "\n");
    notes.push({
      file,
      title: file.path
        .split("/")
        .at(-1)!
        .replace(/\.[^.]+$/, ""),
      folder: folders.join("/"),
      key: `n${notes.length + 1}`,
      ...splitFrontMatter(text),
    });
    if (notes.length > options.maxRecords) {
      throw tooManyRecords(options.maxRecords);
    }
  }
  if (templates) {
    warnings.add(
      "Templates",
      `${templates} ${templates === 1 ? "note" : "notes"} in a templates folder ${templates === 1 ? "was" : "were"} left out.`,
    );
  }
  for (const [extension, count] of others) {
    warnings.add(
      extension ? `.${extension}` : "Other files",
      `${count} ${count === 1 ? "file" : "files"} of this kind ${count === 1 ? "was" : "were"} left out.`,
    );
  }
  return notes;
}

/**
 * An indent that nobody writes. The YAML reader's time grows with the square
 * of one, so front matter with such a line is kept as text.
 */
const ENDLESS_INDENT = /^[ \t]{200}/m;

function splitFrontMatter(
  text: string,
): Pick<Note, "front" | "unread" | "body"> {
  const block =
    /^---[ \t]*\n([\s\S]*?)(?:^|\n)(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!block) return { front: [], unread: null, body: text };
  const body = text.slice(block[0].length);
  if (ENDLESS_INDENT.test(block[1]!)) {
    return { front: [], unread: block[1]!.trim(), body };
  }
  try {
    const front: unknown = parseYaml(block[1]!, {
      maxAliasCount: 20,
      uniqueKeys: false,
      logLevel: "error",
      // Each one goes over its whole line, and nobody reads them.
      prettyErrors: false,
    });
    if (front === null || front === undefined) {
      return { front: [], unread: null, body };
    }
    if (typeof front === "object" && !Array.isArray(front)) {
      return { front: Object.entries(front), unread: null, body };
    }
  } catch {
    // Kept as text below.
  }
  return { front: [], unread: block[1]!.trim(), body };
}

/** A property's values as text, however it nests them. */
function valuesOf(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap(valuesOf);
  if (typeof value === "object") {
    return Object.entries(value).map(
      ([name, inner]) => `${name}: ${valuesOf(inner).join(", ")}`,
    );
  }
  if (typeof value === "boolean") return [value ? "yes" : "no"];
  const text = String(value as string | number).trim();
  return text ? [text] : [];
}

/** "[[Note|label]]" as the words a reader sees. */
const withoutLinks = (value: string) =>
  value.replace(
    /\[\[(?:[^[\]|]*\|)?([^[\]|]*)\]\]/g,
    (_link, words: string) => words,
  );

function recordOf(
  note: Note,
  finder: NoteFinder,
  shelf: PictureShelf,
  warnings: Warnings,
): ProposedRecord {
  const { file, title, folder, key } = note;
  let name = title;
  let summary = "";
  let kind: ImportKind | null = null;
  const names: string[] = [];
  const tags: string[] = [];
  const pictures: number[] = [];
  const secrets: string[] = [];
  const ownNotes: string[] = [];
  const fields: ProposedRecord["fields"] = [];
  let hidden = false;
  /** Whether a mark hides something. One that isn't clear is listed. */
  const hides = (what: string, mark: "hidden" | "unclear" | null): boolean => {
    if (mark === "unclear") warnings.hidRecord(what, file.path, key);
    return mark !== null;
  };
  const labelled = (property: string, words: string) =>
    `**${property.trim()}**\n\n${words}`;

  const links = linksOf(note, finder, shelf, warnings);
  for (const [property, value] of note.front) {
    const word = property
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, " ");
    const written = valuesOf(value);
    const mark = markOfProperty(property, written.join(" "));
    if (mark !== null) {
      if (mark === "open") continue;
      hidden = true;
      // What isn't only a mark can be the secret itself.
      if (mark === "unclear" && written.length) {
        secrets.push(labelled(property, written.join(", ")));
      }
      hides(`The property "${property.trim()}"`, mark);
      continue;
    }
    if (!written.length || SETTINGS.test(word)) continue;
    if (markOfName(property) !== null) {
      secrets.push(labelled(property, written.join(", ")));
      continue;
    }
    if (OWN_NOTES.test(word)) {
      ownNotes.push(labelled(property, written.join(", ")));
      continue;
    }
    const values = written
      .map((words) =>
        withoutComments(words, (comment) => {
          if (comment.trim()) secrets.push(labelled(property, comment.trim()));
          return "";
        }).trim(),
      )
      .filter(Boolean);
    if (!values.length) continue;
    if (NAME.test(word)) name = withoutLinks(values.join(" "));
    else if (OTHER_NAMES.test(word)) {
      for (const value of values) names.push(withoutLinks(value));
    } else if (TAGS.test(word)) {
      for (const value of values) {
        for (const tag of value.split(/[,\s]+/)) tags.push(tag);
      }
    } else if (kind === null && KIND.test(word)) {
      kind = kindNamed(withoutLinks(values[0]!));
    } else if (!summary && SUMMARY.test(word)) {
      summary = withoutLinks(values.join(" "));
    } else {
      const picture = PICTURE.test(word)
        ? shelf.find(pictureIn(values[0]!), folder)
        : null;
      if (picture !== null) pictures.push(picture);
      else {
        fields.push({
          label: property.trim(),
          value: values
            .join(", ")
            .replace(
              /\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]/g,
              (_link, target: string, label: string | undefined) =>
                links.wiki(target.trim(), label?.trim() || null, false),
            ),
        });
      }
    }
  }
  if (note.unread !== null) {
    warnings.add(
      file.path,
      "Loreum couldn't read the properties at the top of this note. The properties stay in the text, and the record is hidden until you share it.",
    );
    hidden = true;
  }

  const safe = safeName(name) || safeName(title) || "Untitled";
  if (safe !== name.trim()) {
    warnings.add(
      file.path,
      `Loreum changed the name to "${safe}", because the original was too long or had characters that names can't have.`,
    );
  }
  // Links in the vault use the file's name, so it stays findable.
  if (nameKey(title) !== nameKey(safe)) names.push(title);

  kind ??= kindOfFolder(folder);
  const entity = kind !== "ARTICLE";
  const read = noteText(
    note.body,
    title,
    links,
    entity ? [BACKSTORY, NOTES] : [],
  );
  if (read.leftOut.length) {
    warnings.add(
      file.path,
      `These parts of the text were left out: ${read.leftOut.join(", ")}. Loreum doesn't import scripts or embedded pages.`,
    );
  }
  for (const mark of read.unclear) warnings.hidText(mark, file.path, key);
  if (read.isTooDeep) warnings.hidUnreadable(file.path, key);
  const cleanTags = [
    ...new Map(
      tags
        .concat(read.tags)
        .map((tag) => tag.replace(/^#/, "").trim())
        .filter(Boolean)
        .map((tag) => [tag.toLowerCase(), tag] as const),
    ).values(),
  ];
  const text = note.unread
    ? `\`\`\`\n${note.unread.replaceAll("```", "'''")}\n\`\`\`\n\n${read.text}`.trim()
    : read.text;
  const [backstory = "", notes = ""] = read.parts;
  for (const tag of cleanTags) {
    if (hides(`The tag "${tag}"`, markOfName(tag))) hidden = true;
  }
  for (const words of new Set([title, name])) {
    if (hides(`The name "${words.slice(0, 80)}"`, markOfTitle(words))) {
      hidden = true;
    }
  }
  for (const part of folder.split("/")) {
    if (hides(`The folder "${part}"`, markOfName(part))) hidden = true;
  }
  return proposedRecord({
    key,
    kind,
    name: safe,
    group: folder,
    place: { file: file.path },
    secret: hidden,
    summary,
    text,
    sections: read.sections,
    backstory,
    notes: [...ownNotes, notes].filter(Boolean).join("\n\n"),
    secrets: secrets.join("\n\n"),
    otherNames: otherNamesOf(safe, names),
    tags: cleanTags.filter((tag) => !isOnlyMark(tag)),
    fields,
    category: folder.split("/").at(-1) || null,
    pictures,
  });
}

function pictureIn(value: string): string {
  const link = /\[\[([^[\]|]+)/.exec(value) ?? /\]\(<?([^)>]+)/.exec(value);
  return (link?.[1] ?? value).trim();
}

/** The kind that the nearest folder with a known name means. */
function kindOfFolder(folder: string): ImportKind {
  for (const name of folder.split("/").reverse()) {
    const kind = knownKind(name.replace(/^[\d._\s-]+/, ""));
    if (kind) return kind;
  }
  return "ARTICLE";
}

function linksOf(
  note: Note,
  finder: NoteFinder,
  shelf: PictureShelf,
  warnings: Warnings,
): NoteLinks {
  const showPicture = (source: string, caption: string): string => {
    const words = /^\d*(?:x\d+)?$/.test(caption) ? "" : caption;
    if (/^[a-z][a-z0-9+.-]*:/i.test(source)) {
      if (!/^https?:/i.test(source)) return words;
      warnings.add(
        note.file.path,
        "A picture from another website was imported as a link. Loreum doesn't download pictures from other websites.",
      );
      return `[${words || "Picture"}](${source})`;
    }
    const picture = shelf.find(source, note.folder);
    if (picture !== null) return pictureMark(picture, words);
    warnings.add(note.file.path, `The picture ${source} isn't in the files.`);
    return words;
  };
  return {
    picture: showPicture,
    wiki: (target, label, embedded) => {
      if (embedded && PictureShelf.holds(target)) {
        return showPicture(target, label ?? "");
      }
      const [path, heading] = target.split("#") as [string, string?];
      if (!path) return label ?? heading ?? "";
      const found = finder.find(path, note.folder);
      if (found) return linkTo(found.key, label);
      const name = safeName(path.split("/").at(-1)!.replace(/\.md$/i, ""));
      if (!name) return label ?? "";
      return label ? `[[${name}|${label}]]` : `[[${name}]]`;
    },
    link: (address, label) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(address)) {
        return /^(?:https?|mailto):/i.test(address) ? null : label;
      }
      const path = decoded(address.split("#")[0]!);
      if (!path) return label;
      const found = finder.find(path, note.folder);
      return found ? linkTo(found.key, label || null) : label;
    },
  };
}

function decoded(address: string): string {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

/** Finds the note a link means, as Obsidian does. */
class NoteFinder {
  private readonly notes: PathIndex<
    Note,
    { byFolder: Map<string, Note>; nearest: Note }
  >;

  constructor(notes: readonly Note[]) {
    this.notes = new PathIndex(
      notes,
      ({ folder, title }) => pathIn(folder, title),
      (named) => {
        const byFolder = new Map<string, Note>();
        let nearest = named[0]!;
        for (const note of named) {
          if (!byFolder.has(note.folder)) byFolder.set(note.folder, note);
          if (note.file.path.length < nearest.file.path.length) nearest = note;
        }
        return { byFolder, nearest };
      },
    );
  }

  /** The note at `path`, which can leave out folders at its start. */
  find(path: string, fromFolder: string): Note | null {
    const parts = path
      .replace(/\.(?:md|markdown)$/i, "")
      .split("/")
      .filter((part) => part && part !== "." && part !== "..");
    const title = parts.pop();
    if (!title) return null;
    const named = this.notes.get(pathIn(parts.join("/"), title));
    return named?.byFolder.get(fromFolder) ?? named?.nearest ?? null;
  }
}

/** A note's path as links compare it, without case and extra spaces. */
const pathIn = (folder: string, title: string) =>
  folder ? `${nameKey(folder)}/${nameKey(title)}` : nameKey(title);
