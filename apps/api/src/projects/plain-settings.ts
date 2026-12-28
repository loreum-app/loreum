/**
 * Project columns that are plain settings: changing one writes no history
 * entry, undo never restores one, and the project snapshot leaves them out.
 */
export const PLAIN_PROJECT_SETTINGS = [
  "usePronouns",
  "theme",
  "kind",
  "playersSeePartySheets",
  "playersSeeNpcSheets",
  "playersSeeStoryboard",
] as const;

export type PlainProjectSetting = (typeof PLAIN_PROJECT_SETTINGS)[number];
