// Characters that start a new line or change how a terminal shows one.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const PLAIN = /^[\w.:/@%+?&=~-]+$/;
const MAX_LENGTH = 200;

/**
 * Text that holds request values, made safe for one log line: control
 * characters are escaped, so a value cannot forge a line of its own.
 */
export function logText(text: string): string {
  return text.replace(
    CONTROL,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** A request value in double quotes, shortened when it is long. */
export function quotedLogValue(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return logText(JSON.stringify((text ?? "-").slice(0, MAX_LENGTH)));
}

/**
 * A request value for a log line: as sent when it is an id, a slug or an
 * address, quoted otherwise, and "-" when the request had none.
 */
export function logValue(value: unknown): string {
  if (value === undefined || value === null) return "-";
  return typeof value === "string" &&
    value.length <= MAX_LENGTH &&
    PLAIN.test(value)
    ? value
    : quotedLogValue(value);
}
