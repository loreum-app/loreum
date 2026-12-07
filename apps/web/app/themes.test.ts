import { readFileSync } from "node:fs";
import path from "node:path";
// culori implements CSS Color 4 parsing (oklch, color-mix inputs), alpha
// compositing, and WCAG contrast, which should not be hand-rolled here.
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
  "input-fill",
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

/**
 * A token as drawn, where "name/20" is Tailwind's opacity modifier
 * (bg-destructive/20): the token at 20% of its own alpha.
 */
function tokenColor(tokens: Tokens, spec: string): Color {
  const [name = spec, percent] = spec.split("/");
  const base = color(tokens, name);
  return percent === undefined
    ? base
    : { ...base, alpha: ((base.alpha ?? 1) * Number(percent)) / 100 };
}

function checkPairs(
  tokens: Tokens,
  pairs: [foreground: string, surface: string][],
  threshold: number,
): PairFailure[] {
  const page = color(tokens, "background");
  return pairs.flatMap(([foreground, surface]) => {
    const shownSurface = over(tokenColor(tokens, surface), page);
    const shownForeground = over(tokenColor(tokens, foreground), shownSurface);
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

/** Text pairs that need 4.5:1. */
function smallTextPairs(mode: Mode): [string, string][] {
  return [
    ["foreground", "background"],
    ["foreground", "card"],
    ["foreground", "popover"],
    ["foreground", "muted"],
    ["card-foreground", "card"],
    ["popover-foreground", "popover"],
    ["primary-foreground", "primary"],
    ["muted-foreground", "background"],
    ["muted-foreground", "card"],
    ["muted-foreground", "popover"],
    ["muted-foreground", "muted"],
    ["muted-foreground", "accent"],
    ["secondary-foreground", "secondary"],
    ["accent-foreground", "accent"],
    ["sidebar-foreground", "sidebar"],
    ["sidebar-primary-foreground", "sidebar-primary"],
    ["destructive", "background"],
    ["destructive", "card"],
    ["destructive", "popover"],
    // The destructive button (button.tsx) tints its fill more in dark mode.
    ["destructive", mode === "dark" ? "destructive/20" : "destructive/10"],
    ["warning", "background"],
    ["warning", "card"],
    ["warning", "popover"],
    // Small labels and numerals (text-xs text-signal).
    ["signal", "background"],
    ["signal", "card"],
    // Links in rendered Markdown (markdown.css).
    ["primary", "background"],
    ["primary", "card"],
    ["scrim-foreground", "scrim"],
  ];
}

/**
 * Pairs that fail today and stay unchanged in this release, each with its
 * measured ratio. The test asserts the failure itself, so a value change
 * that fixes or worsens one shows up here.
 */
const KNOWN_CONTRAST_EXCEPTIONS: Record<string, number> = {
  // Known pre-existing issue: Loreum's bright amber brand primary is too light
  // for link text on the light surfaces. Kept as the brand color for 0.9.0.
  "loreum light: primary on background": 2.11,
  "loreum light: primary on card": 2.21,
  // Known pre-existing issue: Loreum's light amber signal, used for small
  // eyebrow labels and numerals, has the same brand-color limitation.
  "loreum light: signal on background": 3.09,
  "loreum light: signal on card": 3.25,
};

const exceptionKey = (theme: string, mode: Mode, fg: string, bg: string) =>
  `${theme} ${mode}: ${fg} on ${bg}`;

const smallTextCases = themeModes
  .flatMap(([theme, mode]) =>
    smallTextPairs(mode).map(([fg, bg]) => [fg, bg, theme, mode] as const),
  )
  .filter(
    ([fg, bg, theme, mode]) =>
      !(exceptionKey(theme, mode, fg, bg) in KNOWN_CONTRAST_EXCEPTIONS),
  );

const exceptionCases = Object.entries(KNOWN_CONTRAST_EXCEPTIONS).map(
  ([key, ratio]) => {
    const [, theme, mode, fg, bg] =
      /^(\w+) (light|dark): (\S+) on (\S+)$/.exec(key) ?? [];
    return [fg, bg, theme, mode, ratio] as [
      string,
      string,
      ProjectTheme,
      Mode,
      number,
    ];
  },
);

// The ring check stands for the opaque border-ring on a focused control; the
// 50% ring-ring/50 halo around it is decoration, not the indicator.
const FOCUS_SURFACES = ["background", "card", "popover"];
// Inputs are drawn on page, card, and dialog surfaces, and on muted panels
// (the move-to select in the delete-type dialog).
const INPUT_SURFACES = ["background", "card", "popover", "muted"];
// Chart colors are icon and graphic colors, so they need 3:1 against cards.
const CHART_TOKENS = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"];

const bySurface = (surfaces: string[]) =>
  themeModes.flatMap(([theme, mode]) =>
    surfaces.map((surface) => [surface, theme, mode] as const),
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

  it.each(smallTextCases)(
    "keeps %s readable on %s in %s %s mode (4.5:1)",
    (fg, bg, theme, mode) => {
      expect(
        checkPairs(tokensFor(rules, theme, mode), [[fg, bg]], 4.5),
      ).toEqual([]);
    },
  );

  it.each(exceptionCases)(
    "still measures %s on %s in %s %s mode at its recorded ratio, a known exception",
    (fg, bg, theme, mode, ratio) => {
      expect(
        checkPairs(tokensFor(rules, theme, mode), [[fg, bg]], 4.5),
      ).toEqual([{ pair: `${fg} on ${bg}`, ratio, needed: 4.5 }]);
    },
  );

  it.each(bySurface(FOCUS_SURFACES))(
    "keeps the focus ring visible on %s in %s %s mode (3:1)",
    (surface, theme, mode) => {
      expect(
        checkPairs(tokensFor(rules, theme, mode), [["ring", surface]], 3),
      ).toEqual([]);
    },
  );

  it.each(bySurface(INPUT_SURFACES))(
    "keeps input borders visible on %s in %s %s mode (3:1)",
    (surface, theme, mode) => {
      expect(
        checkPairs(tokensFor(rules, theme, mode), [["input", surface]], 3),
      ).toEqual([]);
    },
  );

  it.each(
    themeModes.flatMap(([theme, mode]) =>
      CHART_TOKENS.map((chart) => [chart, theme, mode] as const),
    ),
  )("keeps %s visible on card in %s %s mode (3:1)", (chart, theme, mode) => {
    expect(
      checkPairs(tokensFor(rules, theme, mode), [[chart, "card"]], 3),
    ).toEqual([]);
  });

  // The theme picker's previews show Loreum and Flat in the person's own mode,
  // which can differ from the page's mode inside a world that locks it.
  it.each(["loreum", "flat"])(
    "lets a %s preview render in either mode whatever the page's mode",
    (theme) => {
      const themed = `[data-project-theme="${theme}"]`;
      expect(rules.get(`.dark ${themed}[data-preview-mode="light"]`)).toEqual(
        rules.get(themed),
      );
      expect(rules.get(`${themed}[data-preview-mode="dark"]`)).toEqual(
        rules.get(`.dark ${themed}`),
      );
    },
  );

  it("composites an opacity-modified surface over the background", () => {
    // Red at 10% over white shows as rgb(255 229.5 229.5); worked by hand.
    const fixture = readRules(
      ":root{--background:#ffffff;--destructive:#ff0000}",
    );
    expect(
      checkPairs(
        fixture.get(":root") ?? {},
        [["destructive", "destructive/10"]],
        4.5,
      ),
    ).toEqual([
      { pair: "destructive on destructive/10", ratio: 3.36, needed: 4.5 },
    ]);
  });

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
