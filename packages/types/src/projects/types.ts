import type { WorldCreditKind } from "../profiles";

export type ProjectVisibility = "PRIVATE" | "PUBLIC" | "UNLISTED";

export type ProjectTheme = "loreum" | "flat" | "fantasy" | "console";

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  visibility: ProjectVisibility;
  /** The look of the workspace and public wiki. A plain setting. */
  theme: ProjectTheme;
  ownerId: string;
  /** Whether the world shows pronouns on characters. */
  usePronouns: boolean;
  creditKind: WorldCreditKind;
  creditName: string | null;
  creditUrl: string | null;
  createdAt: string;
  updatedAt: string;
}
