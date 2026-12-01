import {
  Clapperboard,
  Dices,
  Gamepad2,
  PanelsTopLeft,
  PenTool,
  Users,
  type LucideIcon,
} from "lucide-react";

/** Who Loreum is for. The single list used by the landing page, About, and the Product menu. */
export interface Audience {
  title: string;
  /** Short label for compact menus. */
  short: string;
  body: string;
  icon: LucideIcon;
}

export const audiences: Audience[] = [
  {
    title: "Novelists & series authors",
    short: "Novelists",
    body: "Track arcs across books and keep continuity tight over a long series.",
    icon: PenTool,
  },
  {
    title: "Screenwriters & showrunners",
    short: "Screenwriters",
    body: "Structure episodes and seasons and keep every timeline straight.",
    icon: Clapperboard,
  },
  {
    title: "Game narrative designers",
    short: "Game designers",
    body: "Quests, factions, and branching storylines, with the lore behind them.",
    icon: Gamepad2,
  },
  {
    title: "Tabletop game masters",
    short: "Game masters",
    body: "Campaigns, NPCs, and secrets, with a player-facing wiki that keeps them hidden.",
    icon: Dices,
  },
  {
    title: "Comic writers",
    short: "Comic writers",
    body: "Rosters, power sets, and story arcs that run across issues and volumes.",
    icon: PanelsTopLeft,
  },
  {
    title: "Shared-world collaborators",
    short: "Collaborators",
    body: "Writing groups and shared universes working from one source of truth.",
    icon: Users,
  },
];
