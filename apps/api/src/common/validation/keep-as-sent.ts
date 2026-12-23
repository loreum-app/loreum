import { Transform } from "class-transformer";

/**
 * Keeps a body field's value as the client sent it, so `@IsBoolean()` refuses
 * a string. The global ValidationPipe converts implicitly, which would turn any
 * non-empty string, "false" included, into true.
 */
export const KeepAsSent = () =>
  Transform(
    ({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key],
  );
