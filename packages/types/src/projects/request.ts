import type { ProjectTheme, ProjectVisibility } from "./types";
import type { WorldKind } from "../members";

export interface CreateProjectRequest {
  name: string;
  description?: string;
  visibility?: ProjectVisibility;
  theme?: ProjectTheme;
  /**
   * The world's type. Defaults to STORY, or to the template's kind when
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
  /** Tabletop games only. A plain setting: no history entry, no undo. */
  playersSeePartySheets?: boolean;
  /** Tabletop games only. A plain setting: no history entry, no undo. */
  playersSeeNpcSheets?: boolean;
  /** A plain setting: no history entry, no undo. */
  playersSeeStoryboard?: boolean;
}
