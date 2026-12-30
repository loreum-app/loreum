import type { ImportKind } from "@loreum/types";
import { decodeText } from "../files/csv";
import { FileRefusal } from "../files/refusal";
import {
  linkTo,
  pictureMark,
  proposedRecord,
  withoutMarks,
  type ProposedRecord,
} from "../proposal";
import { bbcodeToMarkdown } from "../text/bbcode";
import { HiddenParts } from "../text/hidden-parts";
import {
  isOnlyMark,
  markOfName,
  markOfProperty,
  markOfTitle,
} from "../text/hiding-words";
import { safeAddress } from "../text/html-to-markdown";
import { oneLine } from "../text/lines";
import type { FileTree } from "./file-tree";
import {
  extensionOf,
  tooManyRecords,
  Warnings,
  type FileProposal,
  type ReadOptions,
} from "./input";
import { found } from "./record-limits";
import { nameKey, otherNamesOf, safeName } from "./names";
import { TOO_DEEP } from "./note-text";
import { PictureShelf } from "./picture-shelf";

/*
 * World Anvil has not published what its export holds. The names below come
 * from its public API and from open-source programs that read exports, so
 * everything is optional here, and what isn't known is kept as a field.
 */

/** The most that one file of the export may hold. */
const RECORD_MAX_BYTES = 4 * 1024 * 1024;
/** A value up to this long, on one line, is a field; a longer one is text. */
const FIELD_MAX = 300;

type Json = Record<string, unknown>;

/** World Anvil's templates that are more than an article in Loreum. */
const KINDS = new Map<string, ImportKind>(
  Object.entries({
    person: "CHARACTER",
    settlement: "LOCATION",
    location: "LOCATION",
    landmark: "LOCATION",
    organization: "ORGANIZATION",
    formation: "ORGANIZATION",
    militaryformation: "ORGANIZATION",
    item: "TYPE:Item",
    spell: "TYPE:Spell",
    species: "TYPE:Species",
    vehicle: "TYPE:Vehicle",
  } as const),
);
const ARTICLES = new Set([
  "article",
  "condition",
  "document",
  "ethnicity",
  "language",
  "law",
  "material",
  "militaryconflict",
  "myth",
  "plot",
  "profession",
  "prose",
  "rank",
  "report",
  "ritual",
  "technology",
  "tradition",
]);

/** What isn't about the world, or is read on its own below. */
const OWN = new Set(
  "id uuid title slug name state status iswip isdraft iseditable isfeatured isadultcontent entityclass templatetype template templatename content vignette tags category articleparent parent cover portrait banner excerpt subheading snippet subscribergroups secrets sections relations world author owner user url folderid icon css customcss cssclasses bookcovertitle position views likes wordcount word_count success showseeded showincategories coverisfullwidth covershowtitle displaysidebar displayauthor displaychildrenunder displaysheet displaytitle allowcomments allowcontentcopy commentplaceholder metatitle metadescription editurl creationdate publicationdate notificationdate updatedate lastupdate created updated createdat updatedat granularity theme passcode password isindexed".split(
    " ",
  ),
);
/** Words that only the author sees at World Anvil. */
const AUTHOR_ONLY = new Set(["authornotes", "seeded", "scrapbook"]);
/** Parts of the page, which need no heading of their own. */
const PAGE_PARTS = new Set([
  "sidebarcontent",
  "sidepanelcontenttop",
  "sidepanelcontent",
  "sidebarcontentbottom",
  "footnotes",
  "fullfooter",
  "credits",
]);
const OTHER_NAMES = new Set([
  "alternativename",
  "alternativenames",
  "nickname",
]);
const BACKSTORY = new Set(["history", "backstory"]);

interface Entry {
  file: string;
  json: Json;
  /** Its template, in small letters without spaces. */
  template: string;
}

/** Whether a file of the tree looks like a record of World Anvil's export. */
export function isWorldAnvilRecord(text: string): boolean {
  return /"(?:entityClass|templateType)"\s*:/.test(text);
}

/** Reads the export that World Anvil makes of a world. */
export async function readWorldAnvil(
  tree: FileTree,
  options: ReadOptions,
): Promise<FileProposal> {
  const warnings = new Warnings();
  const entries = await readEntries(tree, options, warnings);
  const shelf = new PictureShelf(tree, warnings);
  const reader = new WorldAnvilReader(entries, shelf, warnings);
  const records = reader.records();
  if (!records.length) {
    throw new FileRefusal(
      "Loreum found no articles that it can read in these files. World Anvil may have changed its export format.",
    );
  }
  await shelf.fill(options.keepPicture);
  return found(records, warnings, shelf.pictures);
}

async function readEntries(
  tree: FileTree,
  options: ReadOptions,
  warnings: Warnings,
): Promise<Entry[]> {
  const entries: Entry[] = [];
  let articles = 0;
  for (const file of tree.files) {
    if (extensionOf(file.path) !== "json") continue;
    const bytes = await file.read(RECORD_MAX_BYTES);
    let value: unknown;
    try {
      value =
        bytes &&
        JSON.parse(withoutMarks(decodeText(bytes).replace(/^\uFEFF/, "")));
    } catch {
      // Named below.
    }
    const list = (Array.isArray(value) ? value : [value]).filter(isJson);
    if (!list.length) {
      warnings.add(
        file.path,
        bytes
          ? "This file can't be read, so it was left out."
          : "This file is too large, so it was left out.",
      );
      continue;
    }
    for (const json of list) {
      const template = templateOf(json);
      entries.push({ file: file.path, json, template });
      if (isArticle(template)) articles += 1;
      if (articles > options.maxRecords)
        throw tooManyRecords(options.maxRecords);
    }
  }
  return entries;
}

const isJson = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const word = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const isArticle = (template: string) =>
  KINDS.has(template) || ARTICLES.has(template);

function templateOf(json: Json): string {
  for (const key of ["entityClass", "templateType", "template"]) {
    const value = json[key];
    if (typeof value === "string" && isArticle(word(value))) return word(value);
  }
  return word(textOf(json.entityClass) || textOf(json.templateType));
}

function textOf(value: unknown): string {
  return typeof value === "string"
    ? value.trim()
    : typeof value === "number"
      ? String(value)
      : "";
}

const idOf = (value: unknown): string =>
  isJson(value) ? textOf(value.id) || textOf(value.uuid) : textOf(value);

class WorldAnvilReader {
  private readonly keys = new Map<string, string>();
  private readonly images = new Map<string, Json>();
  private readonly secrets = new Map<string, Json>();
  /** Ids of secrets by the id of the article that they belong to. */
  private readonly secretsOf = new Map<string, string[]>();
  private readonly articles: (Entry & { key: string })[] = [];
  private missingPictures = 0;

  constructor(
    entries: readonly Entry[],
    private readonly shelf: PictureShelf,
    private readonly warnings: Warnings,
  ) {
    const leftOut = new Map<string, number>();
    for (const entry of entries) {
      const { json, template } = entry;
      const id = idOf(json);
      if (isArticle(template)) {
        const key = `w${this.articles.length + 1}`;
        this.articles.push({ ...entry, key });
        if (id) this.keys.set(id, key);
      } else if (template === "secret") {
        this.secrets.set(id || `file ${entry.file}`, json);
        const article = idOf(json.article);
        const known = this.secretsOf.get(article);
        if (known) known.push(id || `file ${entry.file}`);
        else this.secretsOf.set(article, [id || `file ${entry.file}`]);
      } else if (template === "image") this.images.set(id, json);
      else if (template !== "world" && template !== "category") {
        const name = textOf(json.entityClass) || "Other";
        leftOut.set(name, (leftOut.get(name) ?? 0) + 1);
      }
    }
    for (const [name, count] of leftOut) {
      warnings.add(
        name,
        `${count} ${count === 1 ? "file" : "files"} of this kind ${count === 1 ? "was" : "were"} left out. Loreum reads articles, secrets, and pictures from World Anvil.`,
      );
    }
  }

  records(): ProposedRecord[] {
    const records = this.articles.map((entry) => this.record(entry));
    const placed = new Set(this.usedSecrets);
    const lost = [...this.secrets].filter(([id]) => !placed.has(id));
    for (const [, json] of lost) {
      this.warnings.add(
        textOf(json.title) || "Secret",
        "This secret isn't part of any article in the files, so it was left out.",
      );
    }
    if (this.missingPictures) {
      this.warnings.add(
        "Pictures",
        `World Anvil's export doesn't include ${this.missingPictures} ${this.missingPictures === 1 ? "picture" : "pictures"} that your articles use. Download ${this.missingPictures === 1 ? "it" : "them"} from World Anvil and add ${this.missingPictures === 1 ? "it" : "them"} to the galleries.`,
      );
    }
    return records;
  }

  private readonly usedSecrets = new Set<string>();

  private record({
    file,
    json,
    template,
    key,
  }: Entry & { key: string }): ProposedRecord {
    const title = textOf(json.title) || textOf(json.name);
    const name = safeName(title) || "Untitled";
    if (name !== title) {
      this.warnings.add(
        file,
        `Loreum changed the name to "${name}", because the original was too long or had characters that names can't have.`,
      );
    }
    const kind = KINDS.get(template) ?? "ARTICLE";
    const hidden = new HiddenParts();
    const leftOut = new Set<string>();
    const placed = new Set<string>();
    const convert = (source: string, hide: (words: string) => string) => {
      const converted = bbcodeToMarkdown(source, {
        mention: (id, words) => this.link(id, words),
        picture: (id) => this.picture(id),
        secret: (id) => {
          const words = placed.has(id) ? null : this.secretText(id, convert);
          if (words !== null) placed.add(id);
          else if (!this.secrets.has(id)) {
            this.warnings.add(
              file,
              "This article refers to a secret that isn't in the files.",
            );
          }
          return words ? hide(words) : "";
        },
        hide,
      });
      for (const embed of converted.leftOut) leftOut.add(embed);
      if (converted.isTooDeep) this.warnings.hidUnclear(TOO_DEEP, file, key);
      return converted.text;
    };
    const open = (source: string) =>
      convert(source, (words) => hidden.hide(words));
    const closed = (source: string) => convert(source, (words) => words);

    /** Words for a place that can't hold a hidden part: it follows the text. */
    const hiddenElsewhere: string[] = [];
    const openOnly = (source: string) =>
      convert(source, (words) => {
        hiddenElsewhere.push(words);
        return "";
      });

    const summary = oneLine(
      openOnly(textOf(json.excerpt) || textOf(json.subheading)),
    );
    const text = [open(textOf(json.content) || textOf(json.vignette))];
    const secrets: string[] = [];
    const backstory: string[] = [];
    const otherNames: string[] = [];
    const fields: ProposedRecord["fields"] = [];
    for (const [property, value] of this.properties(json)) {
      const what = word(property);
      if (AUTHOR_ONLY.has(what)) secrets.push(closed(value));
      else if (markOfName(labelOf(property)) !== null) {
        secrets.push(`**${labelOf(property)}**\n\n${closed(value)}`);
      } else if (OTHER_NAMES.has(what)) {
        for (const other of openOnly(value).split(/[,;\n]/)) {
          otherNames.push(other);
        }
      } else if (BACKSTORY.has(what) && kind !== "ARTICLE") {
        backstory.push(open(value));
      } else if (PAGE_PARTS.has(what)) text.push(open(value));
      else {
        const label = labelOf(property);
        const words = open(value);
        // A hidden part can't be kept in a field.
        if (
          words.length <= FIELD_MAX &&
          !/[\n\uE002]/.test(words) &&
          !words.startsWith("![")
        ) {
          if (words) fields.push({ label, value: words });
        } else text.push(`## ${label}\n\n${words}`);
      }
    }

    for (const words of hiddenElsewhere) text.push(hidden.hide(words));
    // The article's secrets that its text doesn't show follow the text.
    for (const id of [
      ...listOf(json.secrets).map((secret) => {
        const known = idOf(secret);
        if (isJson(secret) && !this.secrets.has(known)) {
          this.secrets.set(known || `${key} ${textOf(secret.title)}`, secret);
        }
        return known || `${key} ${isJson(secret) ? textOf(secret.title) : ""}`;
      }),
      ...(this.secretsOf.get(idOf(json)) ?? []),
    ]) {
      if (placed.has(id)) continue;
      placed.add(id);
      const words = this.secretText(id, convert);
      if (words) text.push(hidden.hide(words));
    }
    for (const id of placed) this.usedSecrets.add(id);

    if (leftOut.size) {
      this.warnings.add(
        file,
        `These embedded parts were left out of the text: ${[...leftOut].join(", ")}.`,
      );
    }
    const parts = [text, backstory].map((words) =>
      hidden.settle(words.filter(Boolean).join("\n\n")),
    );
    const sections = parts.flatMap((part) => part.sections);
    const marker = /(?<!\n)\n*<!-- loreum:section [a-z0-9]+ -->/g;
    const past = parts[1]!.text.replace(marker, "").trim();
    const whole = [
      parts[0]!.text,
      ...parts[1]!.sections.map(({ id }) => `<!-- loreum:section ${id} -->`),
    ]
      .filter(Boolean)
      .join("\n\n");
    const tags = tagsOf(json.tags);
    const category = isJson(json.category)
      ? textOf(json.category.title) || null
      : null;
    const pictures = [json.portrait, json.cover].flatMap((value) => {
      const number = this.shelved(value);
      return number === null ? [] : [number];
    });
    return proposedRecord({
      key,
      kind,
      name,
      group: groupOf(json, template),
      place: { file },
      secret: this.isSecret(file, key, json, title, tags, category),
      summary,
      text: whole,
      backstory: past,
      secrets: secrets.filter(Boolean).join("\n\n"),
      sections,
      otherNames: otherNamesOf(name, otherNames),
      tags: tags.filter((tag) => !isOnlyMark(tag)),
      fields,
      category,
      parent:
        this.keys.get(idOf(json.articleParent) || idOf(json.parent)) ?? null,
      pictures: [...new Set(pictures)],
    });
  }

  /** Every property with words in it that isn't read on its own. */
  private properties(json: Json): [string, string][] {
    const found: [string, string][] = [];
    const add = (property: string, value: unknown) => {
      if (OWN.has(word(property)) || word(property).startsWith("display"))
        return;
      const words = this.wordsOf(value);
      if (words) found.push([property, words]);
    };
    for (const [property, value] of Object.entries(json)) add(property, value);
    for (const group of [json.sections, json.relations]) {
      if (isJson(group)) {
        for (const [property, value] of Object.entries(group)) {
          add(property, value);
        }
      }
    }
    return found;
  }

  /** A value as BBCode, with references to articles as mentions. */
  private wordsOf(value: unknown): string {
    if (typeof value === "string" || typeof value === "number") {
      return textOf(value);
    }
    if (Array.isArray(value)) {
      return value
        .map((item) => this.wordsOf(item))
        .filter(Boolean)
        .join(", ");
    }
    if (!isJson(value)) return "";
    if ("content" in value) return textOf(value.content);
    if ("items" in value) return this.wordsOf(value.items);
    const title = textOf(value.title) || textOf(value.name);
    if (!title) return "";
    return `@[${title.replace(/[[\]\n]/g, " ")}](article:${idOf(value)})`;
  }

  private link(id: string, words: string): string {
    const key = this.keys.get(id);
    return key ? linkTo(key, words.replace(/[[\]|]/g, " ").trim()) : words;
  }

  private shelved(value: unknown): number | null {
    const id = idOf(value);
    const image = this.images.get(id) ?? (isJson(value) ? value : null);
    if (!image) return null;
    const names = [image.filename, image.path, image.url, image.title]
      .map((name) => textOf(name).split(/[?#]/)[0]!.split("/").at(-1)!)
      .filter(Boolean);
    for (const name of names) {
      const number = this.shelf.find(name, "");
      if (number !== null) return number;
    }
    if (names.length) this.missingPictures += 1;
    return null;
  }

  private picture(id: string): string {
    const image = this.images.get(id);
    const title = textOf(image?.title);
    const number = this.shelved(id);
    if (number !== null) return pictureMark(number, title);
    if (!image) this.missingPictures += 1;
    const address = safeAddress(textOf(image?.url));
    return address
      ? `[${title.replace(/[[\]\n]/g, " ").trim() || "Picture"}](${address})`
      : title;
  }

  private secretText(
    id: string,
    convert: (source: string, hide: (words: string) => string) => string,
  ): string | null {
    const secret = this.secrets.get(id);
    if (!secret || this.opening.has(id)) return null;
    // A secret can show another one, or itself.
    this.opening.add(id);
    const title = textOf(secret.title);
    const words = convert(textOf(secret.content), (inner) => inner);
    this.opening.delete(id);
    return [title && `**${title.replace(/[*\\[\]]/g, "\\$&")}**`, words]
      .filter(Boolean)
      .join("\n\n");
  }

  private readonly opening = new Set<string>();

  /** Open only when World Anvil shows it to everyone. */
  private isSecret(
    file: string,
    key: string,
    json: Json,
    title: string,
    tags: readonly string[],
    category: string | null,
  ): boolean {
    const hides = (what: string, mark: string | null) => {
      if (mark === "unclear") this.warnings.hidUnclear(what, file, key);
      return mark === "hidden" || mark === "unclear";
    };
    const isMarked = [
      ...tags.map((tag) => hides(`The tag "${tag}"`, markOfName(tag))),
      hides(`The name "${title.slice(0, 80)}"`, markOfTitle(title)),
      category !== null &&
        hides(`The category "${category}"`, markOfName(category)),
      // World Anvil shows an article in progress to everyone.
      json.isWip !== undefined &&
        !isNo(json.isWip) &&
        hides('The mark "work in progress"', "unclear"),
      // Marks that Loreum doesn't know from World Anvil.
      ...Object.entries(json).map(([property, value]) => {
        const said = typeof value === "boolean" ? String(value) : textOf(value);
        return (
          !["state", "isdraft", "iswip"].includes(word(property)) &&
          said !== "" &&
          hides(
            `The property "${labelOf(property)}"`,
            markOfProperty(property, said),
          )
        );
      }),
    ].includes(true);
    const state = json.state === undefined ? "" : word(textOf(json.state));
    if (state !== "public" && state !== "private") {
      this.warnings.add(
        file,
        "The file doesn't say who can read this article, so the article is hidden until you share it.",
      );
    }
    return (
      isMarked ||
      state !== "public" ||
      (json.isDraft !== undefined && !isNo(json.isDraft)) ||
      listOf(json.subscribergroups).length > 0
    );
  }
}

const isNo = (value: unknown) =>
  value === null || ["", "0", "false"].includes(String(value as string));

function listOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (isJson(value)) return Object.values(value);
  return textOf(value) ? [value] : [];
}

function tagsOf(value: unknown): string[] {
  const tags = listOf(value).flatMap((tag) =>
    (isJson(tag) ? textOf(tag.title) || textOf(tag.name) : textOf(tag)).split(
      ",",
    ),
  );
  return [
    ...new Map(
      tags
        .map((tag) => tag.trim())
        .filter(Boolean)
        .map((tag) => [nameKey(tag), tag] as const),
    ).values(),
  ];
}

function groupOf(json: Json, template: string): string {
  const name =
    [json.entityClass, json.templateType, json.template]
      .map(textOf)
      .find((value) => word(value) === template) ?? template;
  return labelOf(name);
}

/** "governmentSystem" or "government_system" as "Government system". */
function labelOf(property: string): string {
  const words = property
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
