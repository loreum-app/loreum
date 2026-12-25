import type {
  ScriptSheetOptions,
  ScriptSheetSaved,
  ScriptSheetSummary,
  TranslationReview,
} from "@loreum/types";
import { api, downloadFile } from "@/lib/api";

/* Voice scripts and translation sheets. */

const sheetsPath = (projectSlug: string) =>
  `/projects/${encodeURIComponent(projectSlug)}/script-sheets`;

const queryOf = (options: object) =>
  new URLSearchParams(
    Object.entries(options).filter(([, value]) => value !== undefined),
  ).toString();

export function getScriptSheetSummary(
  projectSlug: string,
  options: ScriptSheetOptions,
): Promise<ScriptSheetSummary> {
  return api(`${sheetsPath(projectSlug)}?${queryOf(options)}`);
}

/** Saves the file, and remembers what it holds. */
export async function downloadScriptSheet(
  projectSlug: string,
  options: ScriptSheetOptions & { changesOnly: boolean; secrets: boolean },
): Promise<void> {
  const { changesOnly, secrets, ...filter } = options;
  const query = queryOf({
    ...filter,
    rows: changesOnly ? "changes" : "all",
    secrets: secrets ? "include" : "omit",
  });
  const kind = filter.language
    ? `translation-${filter.language}`
    : "voice-script";
  const headers = await downloadFile(
    `${sheetsPath(projectSlug)}/file?${query}`,
    `${projectSlug}-${kind}.xlsx`,
  );
  const held = changesOnly
    ? { version: headers.get("Loreum-Sheet-Version") }
    : { textsVersion: headers.get("Loreum-Sheet-Texts") };
  remember(downloadKey(projectSlug, filter), JSON.stringify(held));
}

// The last download of each set, for the marks that follow it, often days
// later. When storage is turned off, it holds until the page is left.
const downloads = new Map<string, string>();

/** The same for the same filters, in whatever order they were chosen. */
function downloadKey(projectSlug: string, options: ScriptSheetOptions) {
  const filters = new URLSearchParams(queryOf(options));
  filters.sort();
  return `loreum.sheet-download.${projectSlug}?${filters}`;
}

function remember(key: string, held: string) {
  downloads.set(key, held);
  try {
    window.localStorage.setItem(key, held);
  } catch {
    // The map has it.
  }
}

/**
 * Whether the last file of the set downloaded here is still good to mark. One
 * with every text is, until a text changes. One with only the changes since
 * the last mark also depends on what was marked: when a mark is undone, it
 * misses the texts that count as changed again.
 */
export function downloadState(
  projectSlug: string,
  options: ScriptSheetOptions,
  { version, textsVersion }: ScriptSheetSummary,
): "none" | "current" | "older" {
  const key = downloadKey(projectSlug, options);
  let held = downloads.get(key);
  try {
    held = window.localStorage.getItem(key) ?? held;
  } catch {
    // The map has it.
  }
  if (!held) return "none";
  return held === JSON.stringify({ textsVersion }) ||
    held === JSON.stringify({ version })
    ? "current"
    : "older";
}

function forgetDownload(projectSlug: string, options: ScriptSheetOptions) {
  const key = downloadKey(projectSlug, options);
  downloads.delete(key);
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nothing was stored.
  }
}

export async function markScriptSheet(
  projectSlug: string,
  { version, ...options }: ScriptSheetOptions & { version: string },
): Promise<ScriptSheetSaved> {
  const saved = await api<ScriptSheetSaved>(
    `${sheetsPath(projectSlug)}/marks`,
    { method: "POST", body: JSON.stringify({ ...options, version }) },
  );
  // The next mark is for another sheet.
  forgetDownload(projectSlug, options);
  return saved;
}

function formOf(file: File, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append("file", file);
  return form;
}

export function reviewTranslations(
  projectSlug: string,
  file: File,
  signal: AbortSignal,
): Promise<TranslationReview> {
  return api(`${sheetsPath(projectSlug)}/translations/review`, {
    method: "POST",
    body: formOf(file),
    signal,
  });
}

/** Saves what the review with this version showed. */
export function saveTranslations(
  projectSlug: string,
  file: File,
  { version, mismatched }: { version: string; mismatched: boolean },
): Promise<ScriptSheetSaved> {
  return api(`${sheetsPath(projectSlug)}/translations`, {
    method: "POST",
    body: formOf(file, {
      version,
      mismatched: mismatched ? "include" : "omit",
    }),
  });
}

/** Deletes a language, or without one what was marked as recorded. */
export function forgetScriptSheets(
  projectSlug: string,
  language: string | undefined,
): Promise<void> {
  const part = language
    ? `languages/${encodeURIComponent(language)}`
    : "recorded";
  return api(`${sheetsPath(projectSlug)}/${part}`, { method: "DELETE" });
}

// ── Languages ─────────────────────────────────────────────────────────────

/** Languages that games are often translated into. Any code can be typed. */
const COMMON_LANGUAGES = [
  "ar",
  "cs",
  "da",
  "de",
  "el",
  "en",
  "es",
  "es-419",
  "fa",
  "fi",
  "fr",
  "he",
  "hi",
  "hu",
  "id",
  "it",
  "ja",
  "ko",
  "nl",
  "no",
  "pl",
  "pt",
  "pt-BR",
  "ro",
  "ru",
  "sv",
  "th",
  "tr",
  "uk",
  "vi",
  "zh-Hans",
  "zh-Hant",
];

const names = new Intl.DisplayNames(["en"], { type: "language" });

/** "Brazilian Portuguese" for "pt-BR". */
export function languageName(code: string): string {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/** The usual spelling of a typed code, or null when it isn't one. */
export function languageCode(typed: string): string | null {
  const code = typed.trim();
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(code)) return null;
  try {
    return Intl.getCanonicalLocales(code)[0] ?? null;
  } catch {
    return null;
  }
}

/** The languages to choose from: the world's own first, then the others. */
export function languageOptions(used: readonly string[]) {
  const option = (code: string) => ({
    value: code,
    label: languageName(code),
    sublabel: code,
  });
  const byName = (codes: readonly string[]) =>
    codes.map(option).sort((a, b) => a.label.localeCompare(b.label));
  return [
    ...byName(used),
    ...byName(COMMON_LANGUAGES.filter((code) => !used.includes(code))),
  ];
}
