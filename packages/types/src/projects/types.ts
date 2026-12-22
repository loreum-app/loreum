import type { WorldCreditKind } from "../profiles";
import type { WorldKind } from "../members";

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
  /** A story or a game; decides what members are called. A plain setting. */
  kind: WorldKind;
  /**
   * Games only: whether players see the whole sheet of each other's
   * characters. A plain setting.
   */
  playersSeePartySheets: boolean;
  /**
   * Games only: whether players see the whole sheet of characters no player
   * has (NPCs). A plain setting.
   */
  playersSeeNpcSheets: boolean;
  creditKind: WorldCreditKind;
  creditName: string | null;
  creditUrl: string | null;
  /** Created before billing started: never counts toward a plan's world limit. */
  grandfathered: boolean;
  /** Set while the owner's plan doesn't cover this world; writes are refused. ISO date. */
  readOnlySince: string | null;
  createdAt: string;
  updatedAt: string;
}
