import {
  Landmark,
  MapPin,
  PawPrint,
  Sword,
  TextQuote,
  Users,
  type LucideIcon,
} from "lucide-react";
import { QuestIcon } from "@/components/quests/icons";

/** By generator address. */
export const GENERATOR_ICONS: Record<string, LucideIcon> = {
  names: TextQuote,
  characters: Users,
  places: MapPin,
  organizations: Landmark,
  items: Sword,
  creatures: PawPrint,
  quests: QuestIcon,
};
