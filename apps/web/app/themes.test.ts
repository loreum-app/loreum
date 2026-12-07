import { readFileSync } from "node:fs";
import path from "node:path";
import { blend, parse, wcagContrast, type Color } from "culori";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import type { ProjectTheme } from "@loreum/types";
import { PROJECT_THEMES, supportedModes } from "@/lib/themes/project-themes";

type Mode = "light" | "dark";
type Tokens = Record<string, string>;
type RulesBySelector = Map<string, Tokens>;
type PairFailure = { pair: string; ratio: number; needed: number };

const THEME_TOKENS = [
  // shadcn
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "border",
  "input",
  "ring",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "radius",
  "sidebar",
  "sidebar-foreground",
  "sidebar-primary",
  "sidebar-primary-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-border",
  "sidebar-ring",
  // theme
  "signal",
  "warning",
  "scrim",
  "scrim-foreground",
  "grid-line",
  "glow",
  "panel-shadow",
  "dot-glow",
  // font roles
  "font-heading",
  "font-sans",
  "font-mono",
];

/** Custom-property declarations keyed by each selector of every top-level rule. */
function readRules(css: string): RulesBySelector {
  const rules: RulesBySelector = new Map();
  postcss.parse(css).walkRules((rule) => {
    for (const selector of rule.selectors) {
      const tokens = rules.get(selector) ?? {};
      rule.walkDecls(/^--/, (decl) => {
        tokens[decl.prop.slice(2)] = decl.value;
      });
      rules.set(selector, tokens);
    }
  });
  return rules;
}

/**
 * The tokens an element with data-project-theme={theme} resolves to: Loreum's
 * base, then the theme's base, then the theme's dark overrides. This mirrors
 * the cascade in themes.css, where later blocks win on equal specificity.
 */
function tokensFor(
  rules: RulesBySelector,
  theme: ProjectTheme,
  mode: Mode,
): Tokens {
  const themed = `[data-project-theme="${theme}"]`;
  const layers =
    mode === "light"
      ? [":root", themed]
      : [":root", ".dark", themed, `.dark${themed}`, `.dark ${themed}`];
  return Object.assign({}, ...layers.map((s) => rules.get(s) ?? {}));
}

function color(tokens: Tokens, name: string): Color {
  const value = tokens[name];
  const parsed = value === undefined ? undefined : parse(value);
  if (!parsed) throw new Error(`--${name} is not a color: ${value}`);
  return parsed;
}

/** A translucent color as shown over an opaque surface. */
function over(top: Color, surface: Color): Color {
  return (top.alpha ?? 1) < 1 ? blend([surface, top]) : top;
}

function checkPairs(
  tokens: Tokens,
  pairs: [foreground: string, surface: string][],
  threshold: number,
): PairFailure[] {
  const page = color(tokens, "background");
  return pairs.flatMap(([foreground, surface]) => {
    const shownSurface = over(color(tokens, surface), page);
    const shownForeground = over(color(tokens, foreground), shownSurface);
    const ratio =
      Math.round(wcagContrast(shownForeground, shownSurface) * 100) / 100;
    return ratio >= threshold
      ? []
      : [{ pair: `${foreground} on ${surface}`, ratio, needed: threshold }];
  });
}

const rules = readRules(
  readFileSync(path.resolve(__dirname, "themes.css"), "utf8"),
);

const themeModes: [ProjectTheme, Mode][] = PROJECT_THEMES.flatMap((theme) =>
  supportedModes(theme).map((mode): [ProjectTheme, Mode] => [theme, mode]),
);

const BODY_TEXT_PAIRS: [string, string][] = [
  ["foreground", "background"],
  ["foreground", "card"],
  ["foreground", "popover"],
  ["foreground", "muted"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["primary-foreground", "primary"],
  ["muted-foreground", "background"],
  ["muted-foreground", "muted"],
  ["secondary-foreground", "secondary"],
  ["accent-foreground", "accent"],
  ["sidebar-foreground", "sidebar"],
  ["destructive", "background"],
  ["warning", "background"],
  ["scrim-foreground", "scrim"],
];

const INPUT_SURFACES = ["background", "card", "popover"];

const bodyTextCases = themeModes.flatMap(([theme, mode]) =>
  BODY_TEXT_PAIRS.map(([fg, bg]) => [fg, bg, theme, mode] as const),
);
const focusCases = themeModes;
const inputBorderCases = themeModes.flatMap(([theme, mode]) =>
  INPUT_SURFACES.map((surface) => [surface, theme, mode] as const),
);

describe("project theme tokens", () => {
  it("covers exactly the six supported theme and mode combinations", () => {
    expect(themeModes).toEqual([
      ["loreum", "light"],
      ["loreum", "dark"],
      ["flat", "light"],
      ["flat", "dark"],
      ["fantasy", "light"],
      ["console", "dark"],
    ]);
  });

  it.each(themeModes)(
    "defines every theme token for %s in %s mode",
    (theme, mode) => {
      const tokens = tokensFor(rules, theme, mode);
      expect(THEME_TOKENS.filter((name) => !(name in tokens))).toEqual([]);
    },
  );

  it.each(bodyTextCases)(
    "keeps %s readable on %s in %s %s mode (4.5:1)",
    (fg, bg, theme, mode) => {
      expect(
        checkPairs(tokensFor(rules, theme, mode), [[fg, bg]], 4.5),
      ).toEqual([]);
    },
  );

  it.each(focusCases)(
    "keeps the focus ring visible on the background in %s %s mode (3:1)",
    (theme, mode) => {
      expect(
        checkPairs(tokensFor(rules, theme, mode), [["ring", "background"]], 3),
      ).toEqual([]);
    },
  );

  it.each(inputBorderCases)(
    "keeps input borders visible on %s in %s %s mode (3:1)",
    (surface, theme, mode) => {
      expect(
        checkPairs(tokensFor(rules, theme, mode), [["input", surface]], 3),
      ).toEqual([]);
    },
  );

  it("fails a pair below the threshold", () => {
    const fixture = readRules(
      ":root{--background:#ffffff;--foreground:#aaaaaa}",
    );
    expect(
      checkPairs(
        fixture.get(":root") ?? {},
        [["foreground", "background"]],
        4.5,
      ),
    ).toEqual([{ pair: "foreground on background", ratio: 2.32, needed: 4.5 }]);
  });
});
