import type { ProjectTheme } from "@loreum/types";
import { PROJECT_THEMES } from "./project-themes";

export { PROJECT_THEME_COOKIE } from "./boot-script";

/**
 * Reads the project theme cookie the runtime writes on each workspace visit.
 * The cookie is scoped to the project's workspace path, so a request carries
 * at most the one for its project. Returns null for a missing or unknown value.
 */
export function projectThemeFromCookie(
  value: string | undefined,
): ProjectTheme | null {
  return PROJECT_THEMES.find((theme) => theme === value) ?? null;
}
