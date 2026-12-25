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

/** The words without comments, whose words `hide` gets: %% %% as in Obsidian, and HTML's. */
export function withoutComments(
  words: string,
  hide: (hidden: string) => string,
): string {
  return words
    .replace(/%%([\s\S]*?)%%/g, (_comment, hidden: string) => hide(hidden))
    .replace(/<!--([\s\S]*?)(?:-->|$)/g, (_comment, hidden: string) =>
      hide(hidden),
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
