import type { ProjectTheme, ProjectVisibility } from "./types";

export interface CreateProjectRequest {
  name: string;
  description?: string;
  visibility?: ProjectVisibility;
  theme?: ProjectTheme;
}

export interface UpdateProjectRequest {
  name?: string;
  description?: string;
  visibility?: ProjectVisibility;
  /** A plain setting: no history entry, no undo. */
  theme?: ProjectTheme;
  /** A plain setting: no history entry, no undo. */
  usePronouns?: boolean;
}
