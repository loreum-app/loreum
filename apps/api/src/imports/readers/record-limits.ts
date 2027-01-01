import {
  replaceLinks,
  type ProposedPicture,
  type ProposedRecord,
} from "../proposal";
import { isOnlyMark } from "../text/hiding-words";
import { tidyLines } from "../text/lines";
import { PATH_MAX, type FileProposal, type Warnings } from "./input";

/** The most text that one part of a record may hold, in characters. */
export const TEXT_MAX = 95_000;
/** The longest summary; a longer one starts the text. */
const SUMMARY_MAX = 1_000;
/** The longest label of a field, as FieldDefinitionDto has it. */
const LABEL_MAX = 100;
const FIELDS_MAX = 300;
const TAGS_MAX = 50;
const TAG_MAX = 100;
const OTHER_NAMES_MAX = 40;
const CATEGORY_MAX = 100;

/** What a reader found, with every record within the limits. */
export function found(
  records: readonly ProposedRecord[],
  warnings: Warnings,
  pictures: ProposedPicture[] = [],
): FileProposal {
  const kept = withinLimits(records, warnings);
  return { records: kept, warnings: warnings.all(), pictures };
}

/**
 * The records with tidy texts and no more in them than a record can hold.
 * What is moved or left out is named in a warning.
 */
function withinLimits(
  records: readonly ProposedRecord[],
  warnings: Warnings,
): ProposedRecord[] {
  const leftOut = new Map<string, string>();
  const kept = records.flatMap((record) => {
    const { file, row } = record.place;
    const warn = (message: string) => warnings.add(file, message, row);
    const fits = fitted(record, warn);
    const texts = [
      fits.text,
      fits.backstory,
      fits.notes,
      fits.secrets,
      ...fits.sections.map(({ body }) => body),
      ...fits.fields.map(({ value }) => value),
    ];
    if (texts.some(({ length }) => length > TEXT_MAX)) {
      warn(
        `${record.name} is too long to import, so it was left out. Split it into smaller records.`,
      );
      leftOut.set(record.key, record.name);
      return [];
    }
    if (fits.fields.length > FIELDS_MAX) {
      warn(
        `${record.name} has more than ${FIELDS_MAX} properties, so it was left out.`,
      );
      leftOut.set(record.key, record.name);
      return [];
    }
    return [fits];
  });
  return leftOut.size
    ? kept.map((record) => withoutLinksTo(leftOut, record))
    : kept;
}

/** The record with names in place of links to the ones that were left out. */
function withoutLinksTo(
  leftOut: ReadonlyMap<string, string>,
  record: ProposedRecord,
): ProposedRecord {
  const plain = (text: string) =>
    replaceLinks(text, (link, key, label) => {
      const name = leftOut.get(key);
      return name === undefined ? link : (label ?? name);
    });
  return {
    ...record,
    summary: plain(record.summary),
    text: plain(record.text),
    backstory: plain(record.backstory),
    notes: plain(record.notes),
    secrets: plain(record.secrets),
    sections: record.sections.map(({ id, body }) => ({
      id,
      body: plain(body),
    })),
    fields: record.fields.map(({ label, value }) => ({
      label,
      value: plain(value),
    })),
  };
}

/**
 * Without a category that is only a mark, such as a "GM" folder. The mark has
 * hidden the record already, and everyone can see a world's categories.
 */
function categoryOf({ category }: ProposedRecord): string | null {
  if (!category || isOnlyMark(category)) return null;
  return category.slice(0, CATEGORY_MAX);
}

function fitted(
  record: ProposedRecord,
  warn: (message: string) => void,
): ProposedRecord {
  const isLong = record.summary.length > SUMMARY_MAX;
  const longLabels = record.fields.filter((f) => f.label.length > LABEL_MAX);
  if (longLabels.length) {
    warn(
      "A property's name was too long for a field, so the property was added to the text.",
    );
  }
  const cut = <T>(list: T[], most: number, what: string): T[] => {
    if (list.length <= most) return list;
    warn(
      `This record has ${list.length} ${what}. Only the first ${most} are imported.`,
    );
    return list.slice(0, most);
  };
  return {
    ...record,
    group: record.group.slice(0, PATH_MAX),
    summary: isLong ? "" : record.summary,
    text: tidyLines(
      [
        isLong ? record.summary : "",
        record.text,
        ...longLabels.map(({ label, value }) => `${label}: ${value}`),
      ]
        .filter(Boolean)
        .join("\n\n"),
    ),
    backstory: tidyLines(record.backstory),
    notes: tidyLines(record.notes),
    secrets: tidyLines(record.secrets),
    sections: record.sections.map(({ id, body }) => ({
      id,
      body: tidyLines(body),
    })),
    otherNames: cut(record.otherNames, OTHER_NAMES_MAX, "other names"),
    tags: cut(
      [...new Set(record.tags.map((tag) => tag.slice(0, TAG_MAX)))],
      TAGS_MAX,
      "tags",
    ),
    fields: record.fields.filter((f) => f.label.length <= LABEL_MAX),
    category: categoryOf(record),
  };
}
