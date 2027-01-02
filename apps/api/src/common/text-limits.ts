import { BadRequestException, Injectable } from "@nestjs/common";
import type { ArgumentMetadata, PipeTransform } from "@nestjs/common";
import { PROSE_MAX } from "./prose-limits";

/** The longest summary of a record. Lists hold the summary of every record. */
export const SUMMARY_MAX = 2_000;

/** The most characters that one record's custom field values hold together. */
export const FIELD_VALUES_MAX = 100_000;

/**
 * Properties that repeat what the client read, to compare it with what is
 * stored now. They aren't saved, and can repeat a text from before the limit.
 */
const REPEATED_TEXTS = new Set(["expected", "shownTexts"]);

/** The longest name, title, tag, or written date. Lists repeat these. */
const NAME_MAX = 500;
const URL_MAX = 2_000;

/** The limits of texts that are shorter than prose, by property. */
const SHORT_TEXTS = new Map([
  ...[
    "name",
    "title",
    "label",
    "targetLabel",
    "tags",
    "color",
    "icon",
    "date",
    "endDate",
    "periodStart",
    "periodEnd",
  ].map((property) => [property, NAME_MAX] as const),
  ["imageUrl", URL_MAX],
]);

/** Properties whose own property names a world's authors choose. */
const AUTHORS_PROPERTIES = new Set(["customFields", "fields"]);

interface Waiting {
  value: unknown;
  path: string;
  /** The longest text allowed here. */
  max: number;
  /** Whether property names here are the authors' and say nothing of length. */
  named: boolean;
}

/** Where `value` holds a text past its limit, such as "statuses.0.status". */
function overlongTextIn(
  value: unknown,
): { path: string; max: number } | undefined {
  // A list instead of recursion, so that deep nesting can't exhaust the stack.
  const waiting: Waiting[] = [
    { value, path: "", max: PROSE_MAX, named: false },
  ];
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const { value: current, path, max, named } = next;
    if (typeof current === "string") {
      if (current.length > max) return { path: path || "text", max };
    } else if (current && typeof current === "object") {
      const isList = Array.isArray(current);
      for (const [key, inner] of Object.entries(current)) {
        if (REPEATED_TEXTS.has(key)) continue;
        if (typeof inner !== "string" && typeof inner !== "object") continue;
        waiting.push({
          value: inner,
          path: path ? `${path}.${key}` : key,
          // The items of a list have the limit of the list.
          max: isList
            ? max
            : ((named ? undefined : SHORT_TEXTS.get(key)) ?? PROSE_MAX),
          named: named || AUTHORS_PROPERTIES.has(key),
        });
      }
    }
  }
  return undefined;
}

/** Refuses a request that holds a text longer than its record can keep. */
export function assertTextLengths(value: unknown): void {
  const overlong = overlongTextIn(value);
  if (!overlong) return;
  // A list, as the DTOs' own checks answer.
  throw new BadRequestException([
    `${overlong.path} must be shorter than or equal to ${overlong.max} characters`,
  ]);
}

/**
 * The limit for every text of a request body, so that a field whose DTO sets
 * none can't hold megabytes that later reads have to load.
 */
@Injectable()
export class TextLimitPipe implements PipeTransform {
  transform(value: unknown, { type }: ArgumentMetadata): unknown {
    if (type === "body") assertTextLengths(value);
    return value;
  }
}
