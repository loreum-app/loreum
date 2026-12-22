import type { ProjectTheme, ProjectVisibility } from "./types";
import type { WorldKind } from "../members";

export interface CreateProjectRequest {
  name: string;
  description?: string;
  visibility?: ProjectVisibility;
  theme?: ProjectTheme;
  /**
   * A story or a game. Defaults to a story, or to the template's kind when
   * the world is made from a template.
   */
  kind?: WorldKind;
}

export interface UpdateProjectRequest {
  name?: string;
  description?: string;
  visibility?: ProjectVisibility;
  /** A plain setting: no history entry, no undo. */
  theme?: ProjectTheme;
  /** A plain setting: no history entry, no undo. */
  usePronouns?: boolean;
  /** A plain setting: no history entry, no undo. */
  kind?: WorldKind;
  /** Games only. A plain setting: no history entry, no undo. */
  playersSeePartySheets?: boolean;
  /** Games only. A plain setting: no history entry, no undo. */
  playersSeeNpcSheets?: boolean;
}
