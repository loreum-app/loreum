import { randomBytes } from "node:crypto";

// Marks where a hidden part was until its marker gets a line of its own.
const TOKEN = /\uE002(\d+)\uE002/g;
/** The most sections of one record; the parts after that join the last one. */
const MAX_SECTIONS = 90;

/** Matches the ids that clients make for sections (CLIENT_ID_PATTERN). */
export function newSectionId(): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
  return [...randomBytes(24)].map((byte) => alphabet[byte % 36]).join("");
}

type Hide = (hidden: string) => string;

/** The words without what chat programs hide: ||spoiler|| and >!spoiler!<. */
function withoutSpoilers(words: string, hide: Hide): string {
  // Two lines can also stand between two cells of a table.
  const parts = words.includes("||")
    ? words
        .split(/(^[ \t]*\|(?!\|).*$)/m)
        .map((part, index) =>
          part.replace(
            index % 2
              ? /(?<![|\\])\|\|(?=[^|\s])((?:[^|]|\|(?!\|))*?[^|\\\s])\|\|(?!\|)/g
              : /(?<![|\\])\|\|(?!\|)((?:(?!\n[ \t]*\n)[\s\S])*?[^|\\])\|\|(?!\|)/g,
            (_spoiler, hidden: string) => hide(hidden),
          ),
        )
    : [words];
  const text = parts.join("");
  let open = "";
  let from = 0;
  for (;;) {
    const start = text.indexOf(">!", from);
    const end = start === -1 ? -1 : text.indexOf("!<", start + 2);
    if (end === -1) return open + text.slice(from);
    open += text.slice(from, start) + hide(text.slice(start + 2, end));
    from = end + 2;
  }
}

/** The words without Obsidian's comments, %%like this%%, and spoilers. */
export function withoutHiddenWords(words: string, hide: Hide): string {
  return withoutSpoilers(
    words.replace(/%%([\s\S]*?)%%/g, (_comment, hidden: string) =>
      hide(hidden),
    ),
    hide,
  );
}

/** The words without anything that hides them inside a line, HTML's comments too. */
export function withoutComments(words: string, hide: Hide): string {
  return withoutHiddenWords(words, hide).replace(
    /<!--([\s\S]*?)(?:-->|$)/g,
    (_comment, hidden: string) => hide(hidden),
  );
}

/** The parts of one record's text that its source hides from readers. */
export class HiddenParts {
  private readonly bodies: (string | null)[] = [];

  /** Takes `body` out of the text and returns what to write in its place. */
  hide(body: string): string {
    // A part inside another becomes words of the outer one.
    const words = body
      .replace(TOKEN, (_token, index: string) => this.take(Number(index)))
      .trim();
    if (!words) return "";
    this.bodies.push(words);
    return `\uE002${this.bodies.length - 1}\uE002`;
  }

  private take(index: number): string {
    const words = this.bodies[index] ?? "";
    this.bodies[index] = null;
    return words;
  }

  /**
   * The text with the marker of each section after the block it was in, and
   * the sections' words.
   */
  settle(text: string): {
    text: string;
    sections: { id: string; body: string }[];
  } {
    const sections: { id: string; body: string }[] = [];
    if (!this.bodies.length) return { text, sections };
    const blocks = text.split(/\n[ \t]*\n/).flatMap((block) => {
      const markers: string[] = [];
      const open = block.replace(TOKEN, (_token, index: string) => {
        const body = this.take(Number(index));
        if (!body) return "";
        const last = sections.at(-1);
        if (last && sections.length >= MAX_SECTIONS) {
          last.body += `\n\n${body}`;
          return "";
        }
        const section = { id: newSectionId(), body };
        sections.push(section);
        markers.push(`<!-- loreum:section ${section.id} -->`);
        return "";
      });
      return [...(open.trim() ? [open.trimEnd()] : []), ...markers];
    });
    return { text: blocks.join("\n\n"), sections };
  }
}
