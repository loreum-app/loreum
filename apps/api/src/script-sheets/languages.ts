import { ValidateBy } from "class-validator";

/** The longest code taken, such as "zh-Hant-HK". */
const MAX_CODE_LENGTH = 35;

/** The usual spelling of a BCP 47 code ("pt-BR" for "pt-br"), or null. */
export function languageCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim();
  // Extensions and private codes have a part of one letter.
  if (
    code.length > MAX_CODE_LENGTH ||
    !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(code)
  ) {
    return null;
  }
  try {
    return Intl.getCanonicalLocales(code)[0] ?? null;
  } catch {
    return null;
  }
}

export const IsLanguage = () =>
  ValidateBy({
    name: "isLanguage",
    validator: {
      validate: (value) => value !== undefined && languageCode(value) === value,
      defaultMessage: () =>
        "language must be a language code such as fr or pt-BR",
    },
  });

export function readsRightToLeft(code: string): boolean {
  const locale = new Intl.Locale(code) as Intl.Locale & {
    getTextInfo?: () => { direction: string };
  };
  return locale.getTextInfo?.().direction === "rtl";
}
