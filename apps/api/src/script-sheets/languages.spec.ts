import { afterEach, describe, expect, it, vi } from "vitest";
import { readsRightToLeft } from "./languages";

describe("The direction of a language", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["ar", true],
    ["he", true],
    ["fa-IR", true],
    ["az-Arab", true],
    ["fr", false],
    ["zh-Hant", false],
  ])("of %s is right to left: %s", (code, expected) => {
    expect(readsRightToLeft(code)).toBe(expected);
  });

  it("is known where Node gives it as a property, not a method", () => {
    class OlderLocale {
      readonly textInfo = { direction: "rtl" };
    }
    vi.stubGlobal("Intl", { ...Intl, Locale: OlderLocale });

    expect(readsRightToLeft("ar")).toBe(true);
  });
});
