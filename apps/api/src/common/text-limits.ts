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

/** Where in `value` a text longer than PROSE_MAX is, such as "statuses.0.status". */
export function overlongTextIn(value: unknown): string | undefined {
  // A list instead of recursion, so that deep nesting can't exhaust the stack.
  const waiting: { value: unknown; path: string }[] = [{ value, path: "" }];
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const { value: current, path } = next;
    if (typeof current === "string") {
      if (current.length > PROSE_MAX) return path || "text";
    } else if (current && typeof current === "object") {
      for (const [key, inner] of Object.entries(current)) {
        if (REPEATED_TEXTS.has(key)) continue;
        if (typeof inner !== "string" && typeof inner !== "object") continue;
        waiting.push({ value: inner, path: path ? `${path}.${key}` : key });
      }
    }
  }
  return undefined;
}

function textLengthProblem(value: unknown): string | undefined {
  const path = overlongTextIn(value);
  return path === undefined
    ? undefined
    : `${path} must be shorter than or equal to ${PROSE_MAX} characters`;
}

/** Refuses a request that holds a text longer than any record can keep. */
export function assertTextLengths(value: unknown): void {
  const problem = textLengthProblem(value);
  if (problem) throw new BadRequestException(problem);
}

/**
 * The limit for every text of a request body, so that a field whose DTO sets
 * none can't hold megabytes that later reads have to load.
 */
@Injectable()
export class TextLimitPipe implements PipeTransform {
  transform(value: unknown, { type }: ArgumentMetadata): unknown {
    const problem = type === "body" ? textLengthProblem(value) : undefined;
    // A list, as ValidationPipe answers.
    if (problem) throw new BadRequestException([problem]);
    return value;
  }
}
