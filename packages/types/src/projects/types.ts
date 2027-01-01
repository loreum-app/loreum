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
  /** The world's type; decides what members are called. A plain setting. */
  kind: WorldKind;
  /**
   * Tabletop games only: whether players see the whole sheet of each other's
   * characters. A plain setting.
   */
  playersSeePartySheets: boolean;
  /**
   * Tabletop games only: whether players see the whole sheet of characters no player
   * has (NPCs). A plain setting.
   */
  playersSeeNpcSheets: boolean;
  /**
   * Whether players or readers can open the storyboard, as far as the public
   * wiki shows it. A plain setting.
   */
  playersSeeStoryboard: boolean;
  /**
   * How far the players have got in the story: reveals that hold from a later
   * moment are not active yet. Only authors receive these; see PlayersNow.
   */
  playersNowSet?: boolean;
  playersNowEventId?: string | null;
  playersNowDate?: string | null;
  playersNowValue?: number | null;
  playersNowWritten?: string | null;
  creditKind: WorldCreditKind;
  creditName: string | null;
  creditUrl: string | null;
  /** Created before billing started: never counts toward a plan's world limit. */
  grandfathered: boolean;
  /** Set while the owner's plan doesn't cover this world; writes are refused. ISO date. */
  readOnlySince: string | null;
  /**
   * Whether authors can create secret sections. Only on a single project's
   * GET and PATCH responses, and only for authors.
   */
  secretSectionsEnabled?: boolean;
  /** Whether authors write texts together; sent like secretSectionsEnabled. */
  coEditingEnabled?: boolean;
  /**
   * Set when open pages can be told to load again (POST collab/page-tickets).
   * Only on a single project's GET and PATCH responses, for every member.
   */
  liveUpdates?: true;
  /** Whether authors can make a map's layer secret; sent like secretSectionsEnabled. */
  secretMapLayersEnabled?: boolean;
  createdAt: string;
  updatedAt: string;
}
