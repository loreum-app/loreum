/*
 * Clean-up of lines in time that grows only with the text. A pattern such as
 * /[ \t]+$/gm takes time that grows with the square of a run of spaces, and an
 * author's file can hold any number of them.
 */

/**
 * The text without spaces at the ends of its lines and with one empty line at
 * most in a row. Two spaces at the end stay: in Markdown they break the line.
 */
export function tidyLines(text: string): string {
  const lines: string[] = [];
  let empty = false;
  for (const line of text.split("\n")) {
    let end = line.length;
    while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) {
      end -= 1;
    }
    if (end === 0) {
      if (!empty) lines.push("");
      empty = true;
      continue;
    }
    empty = false;
    lines.push(line.slice(end) === "  " ? line : line.slice(0, end));
  }
  return lines.join("\n").trim();
}

/** The text on one line, with a space where a line ended. */
export function oneLine(text: string): string {
  const lines = text.split("\n");
  return lines
    .map((line, index) =>
      index < lines.length - 1
        ? line.trimEnd().replace(/\\$/, "").trim()
        : line.trim(),
    )
    .filter(Boolean)
    .join(" ");
}
