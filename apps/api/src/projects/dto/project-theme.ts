import type { ProjectTheme } from "../../../generated/prisma/client";

export const PROJECT_THEMES = [
  "loreum",
  "flat",
  "fantasy",
  "console",
] as const satisfies readonly ProjectTheme[];

// Fails to compile when a ProjectTheme in the Prisma schema is missing from
// PROJECT_THEMES, so validation can't reject a theme the database accepts.
type UnlistedTheme = Exclude<ProjectTheme, (typeof PROJECT_THEMES)[number]>;
true satisfies [UnlistedTheme] extends [never] ? true : never;
