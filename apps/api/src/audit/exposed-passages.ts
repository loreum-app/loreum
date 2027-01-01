import { withoutMarkers } from "../sections/section-text";

/** A sentence of fewer words is too common to say where it came from. */
const MIN_WORDS = 3;
/** This many words in a row are taken for a copy of the same passage. */
const RUN_WORDS = 6;

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const words = new Intl.Segmenter("en", { granularity: "word" });

/**
 * The sentences of a restored text that a secret section has now and the
 * text's open part doesn't, so the restore shows them to everyone who can
 * read the record. A sentence counts when the section has all of its words in
 * a row, or for a long one six of them in a row. Case, punctuation, formatting,
 * and line breaks make no difference.
 */
export function exposedPassages(texts: {
  /** The text as the restore stores it. */
  restored: string;
  /** The text it replaces. */
  current: string;
  /** The words of the record's secret sections. */
  sections: string[];
}): string[] {
  const secret = new Set(
    texts.sections.flatMap((section) => [...wordRuns(section)]),
  );
  if (!secret.size) return [];
  const open = wordRuns(withoutMarkers(texts.current));
  const exposed = sentencesOf(withoutMarkers(texts.restored)).filter(
    (sentence) => {
      const spoken = wordsOf(sentence);
      if (spoken.length < MIN_WORDS) return false;
      return runsOf(spoken, Math.min(spoken.length, RUN_WORDS)).some(
        (run) => secret.has(run) && !open.has(run),
      );
    },
  );
  return [...new Set(exposed)];
}

/** A text's sentences, without the marks of lists, headings, and quotes. */
export function sentencesOf(text: string): string[] {
  const blocks = text.split(/\n\s*\n|\n(?=\s*(?:[-*+>]\s|#+\s|\d+[.)]\s))/);
  return blocks.flatMap((block) => {
    const line = block
      .replace(/^\s*(?:(?:[-*+>]|#+|\d+[.)])\s+)*/, "")
      .replace(/\s+/g, " ");
    return [...sentences.segment(line)]
      .map(({ segment }) => segment.trim())
      .filter(Boolean);
  });
}

function wordsOf(text: string): string[] {
  const shown = text
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/_/g, " ")
    .replace(/’/g, "'")
    .normalize("NFKC")
    .toLowerCase();
  return [...words.segment(shown)]
    .filter(({ isWordLike }) => isWordLike)
    .map(({ segment }) => segment);
}

/** Every run of words in a text that a sentence can be compared by. */
function wordRuns(text: string): Set<string> {
  const all = wordsOf(text);
  const runs = new Set<string>();
  for (let length = MIN_WORDS; length <= RUN_WORDS; length += 1) {
    for (const run of runsOf(all, length)) runs.add(run);
  }
  return runs;
}

function runsOf(all: string[], length: number): string[] {
  return Array.from({ length: Math.max(0, all.length - length + 1) }, (_, at) =>
    all.slice(at, at + length).join(" "),
  );
}
