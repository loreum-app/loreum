import { readFileSync } from "node:fs";
import path from "node:path";
// culori implements CSS Color 4 parsing (oklch, color-mix inputs), alpha
// compositing, and WCAG contrast, which should not be hand-rolled here.
import { blend, formatHex, parse, wcagContrast, type Color } from "culori";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import type { ProjectTheme } from "@loreum/types";
import { PROJECT_THEMES, supportedModes } from "@/lib/themes/project-themes";
import { sceneTheme } from "@/lib/themes/scene";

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
  "signal-text",
  "link",
  "warning",
  "diff-added",
  "diff-added-foreground",
  "diff-removed",
  "diff-removed-foreground",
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

/** The theme's own selectors for a mode: its base, then its dark overrides. */
function themeSelectors(theme: ProjectTheme, mode: Mode): string[] {
  const themed = `[data-project-theme="${theme}"]`;
  return mode === "light"
    ? [themed]
    : [themed, `.dark${themed}`, `.dark ${themed}`];
}

function mergeRules(rules: RulesBySelector, selectors: string[]): Tokens {
  return Object.assign({}, ...selectors.map((s) => rules.get(s) ?? {}));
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
  const base = mode === "light" ? [":root"] : [":root", ".dark"];
  return mergeRules(rules, [...base, ...themeSelectors(theme, mode)]);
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
    // Small amber labels and numerals (text-xs text-signal-text).
    ["signal-text", "background"],
    ["signal-text", "card"],
    // Links in rendered Markdown (markdown.css) and link buttons.
    ["link", "background"],
    ["link", "card"],
    ["scrim-foreground", "scrim"],
    // The lightbox's counter and caption (gallery-lightbox.tsx).
    ["scrim-foreground/70", "scrim"],
    ["scrim-foreground/85", "scrim"],
    // The active sidebar item.
    ["sidebar-accent-foreground", "sidebar-accent"],
    // The primary button on hover (button.tsx).
    ["primary-foreground", "primary/90"],
    // Word changes in history diffs (history-entry.tsx).
    ["diff-added-foreground", "diff-added"],
    ["diff-removed-foreground", "diff-removed"],
  ];
}

const smallTextCases = themeModes.flatMap(([theme, mode]) =>
  smallTextPairs(mode).map(([fg, bg]) => [fg, bg, theme, mode] as const),
);

// The ring check stands for the opaque border-ring on a focused control; the
// 50% ring-ring/50 halo around it is decoration, not the indicator.
const FOCUS_SURFACES = ["background", "card", "popover"];
// Inputs are drawn on page, card, and dialog surfaces, and on muted panels
// (the move-to select in the delete-type dialog).
const INPUT_SURFACES = ["background", "card", "popover", "muted"];
// Switches are drawn in settings forms on the page, cards, and dialogs.
const SWITCH_SURFACES = ["background", "card", "popover"];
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

  // Checks the theme's own blocks, without Loreum's :root and .dark, so a
  // theme that leaves out a token fails instead of inheriting Loreum's value.
  // Loreum's own blocks share their rules with :root and .dark.
  it.each(themeModes)(
    "defines every theme token for %s in %s mode",
    (theme, mode) => {
      const tokens = mergeRules(rules, themeSelectors(theme, mode));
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

  it.each(bySurface(FOCUS_SURFACES))(
    "keeps the focus ring visible on %s in %s %s mode (3:1)",
    (surface, theme, mode) => {
      expect(
        checkPairs(tokensFor(rules, theme, mode), [["ring", surface]], 3),
      ).toEqual([]);
    },
  );

  // The gallery lightbox is drawn on the scrim. Its buttons use a
  // scrim-foreground/60 focus ring (gallery-lightbox.tsx), because --ring is
  // chosen for the theme's own surfaces and can be too dark on the scrim.
  it.each(themeModes)(
    "keeps the lightbox focus ring visible on the scrim in %s %s mode (3:1)",
    (theme, mode) => {
      expect(
        checkPairs(
          tokensFor(rules, theme, mode),
          [["scrim-foreground/60", "scrim"]],
          3,
        ),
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

  // The unchecked switch's track fill is too faint to mark the control, so
  // switch.tsx outlines it in --input.
  it.each(bySurface(SWITCH_SURFACES))(
    "keeps the unchecked switch's outline visible on %s in %s %s mode (3:1)",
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

  // The galaxy's scene is written in hex. Loreum is left out because its tokens
  // are oklch values that the scene approximates.
  it.each(themeModes.filter(([theme]) => theme !== "loreum"))(
    "keeps the galaxy's scene colors in step with the %s %s theme tokens",
    (theme, mode) => {
      const tokens = tokensFor(rules, theme, mode);
      const hex = (name: string) => formatHex(color(tokens, name));
      const scene = sceneTheme(theme, mode);
      expect({
        background: formatHex(scene.background ?? scene.fog.color),
        signal: formatHex(scene.signal),
        ink: formatHex(scene.node.ink),
        typeColors: [
          scene.typeColors.CHARACTER,
          scene.typeColors.LOCATION,
          scene.typeColors.ORGANIZATION,
          scene.typeColors.ITEM,
        ].map((value) => formatHex(value)),
      }).toEqual({
        background: hex("background"),
        signal: hex("primary"),
        ink: hex("foreground"),
        typeColors: ["chart-1", "chart-2", "chart-3", "chart-4"].map(hex),
      });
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
