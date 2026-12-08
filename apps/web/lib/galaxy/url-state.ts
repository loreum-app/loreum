import type { FocusArrangement } from "./layout";
import type { GalaxyModel } from "./model";
import { clampYear } from "./state";

// The wiki page is cached on the server, so callers read these parameters
// after mount from window.location, never during the server render.

export type GalaxyView = "map" | "list";

const DECIMAL = /^-?\d+(\.\d+)?$/;

/**
 * The galaxy's view from the query string. An unknown focus slug, a year that
 * isn't a plain decimal number, and any year in a world with no timeline read as
 * null; a year outside the range is clamped into it. `arr=disc` reads as the
 * disc arrangement and anything else as the sphere.
 */
export function readGalaxyUrl(
  params: URLSearchParams,
  model: GalaxyModel,
): {
  focusId: string | null;
  year: number | null;
  view: GalaxyView;
  arrangement: FocusArrangement;
} {
  const slug = params.get("focus");
  const focused =
    slug === null
      ? undefined
      : model.payload.entities.find((entity) => entity.slug === slug);

  // Plain decimals only, so "0x10", "1e1", and "" aren't read as years.
  const rawYear = params.get("year")?.trim() ?? "";
  const year =
    model.range && DECIMAL.test(rawYear)
      ? clampYear(model, Number(rawYear))
      : null;

  return {
    focusId: focused?.id ?? null,
    year,
    view: params.get("view") === "list" ? "list" : "map",
    arrangement: params.get("arr") === "disc" ? "disc" : "sphere",
  };
}

/** Decimal places needed to write a multiple of the step exactly. */
function stepDecimals(step: number): number {
  for (let decimals = 0; decimals < 12; decimals += 1) {
    if (Number(step.toFixed(decimals)) === step) return decimals;
  }
  return 12;
}

/**
 * The query string for the galaxy's view, keeping every other parameter. The
 * year is rounded to the small step's decimals; the map view and the sphere
 * arrangement are the defaults and aren't written. The caller's params are
 * not changed.
 */
export function writeGalaxyUrl(
  params: URLSearchParams,
  state: {
    focusSlug: string | null;
    year: number;
    view: GalaxyView;
    arrangement: FocusArrangement;
  },
  steps: { small: number; large: number },
): string {
  const next = new URLSearchParams(params);
  if (state.focusSlug === null) next.delete("focus");
  else next.set("focus", state.focusSlug);
  // Number() turns a rounded "-0" back into 0 so the URL shows "0".
  next.set(
    "year",
    String(Number(state.year.toFixed(stepDecimals(steps.small)))),
  );
  if (state.view === "list") next.set("view", "list");
  else next.delete("view");
  if (state.arrangement === "disc") next.set("arr", "disc");
  else next.delete("arr");
  return next.toString();
}
