"use client";

import Link from "next/link";
import {
  Building2,
  Clock,
  BookOpen,
  MapPin,
  MapPinned,
  Network,
  Plus,
  ScrollText,
  Spline,
  Users,
} from "lucide-react";
import type { EntityListItem, LoreCategory } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { QuestIcon } from "@/components/quests/icons";
import { api } from "@/lib/api";
import { useCustomTypes } from "@/lib/custom-types-context";
import { newPlotlineHref } from "@/lib/plotlines/structures";
import { singularTypeName } from "@/lib/type-noun";
import type { NewRecord } from "./create-record-dialog";

const capitalized = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** The kinds of record an author can add, each opening its own form. */
export function NewRecordMenu({
  projectSlug,
  hasQuests,
  onChoose,
  onError,
}: {
  projectSlug: string;
  hasQuests: boolean;
  onChoose: (record: NewRecord) => void;
  /** Called with why a form couldn't open, and with null on a new choice. */
  onError: (message: string | null) => void;
}) {
  const { types } = useCustomTypes();
  const base = `/projects/${projectSlug}`;

  const choose = async (record: NewRecord | Promise<NewRecord>) => {
    onError(null);
    try {
      onChoose(await record);
    } catch {
      onError("Couldn't open the form. Check your connection and try again.");
    }
  };
  const newMap = () =>
    api<EntityListItem[]>(`${base}/entities?type=LOCATION`).then(
      (locations): NewRecord => ({ kind: "map", locations }),
    );
  const newArticle = () =>
    api<LoreCategory[]>(`${base}/lore-categories`).then(
      (categories): NewRecord => ({
        kind: "lore",
        categories: categories.map(({ name }) => name),
      }),
    );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="lg" />}>
        <Plus />
        New
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem
          onClick={() => void choose({ kind: "entity", type: "CHARACTER" })}
        >
          <Users />
          Character
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => void choose({ kind: "entity", type: "LOCATION" })}
        >
          <MapPin />
          Location
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => void choose({ kind: "entity", type: "ORGANIZATION" })}
        >
          <Building2 />
          Organization
        </DropdownMenuItem>
        {types?.map(({ id, slug, name, icon, color }) => (
          <DropdownMenuItem
            key={id}
            onClick={() =>
              void choose({
                kind: "entity",
                type: "ITEM",
                itemType: { id, slug },
              })
            }
          >
            <EntityTypeIcon icon={icon} color={color} />
            {capitalized(singularTypeName(name))}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void choose({ kind: "relationship" })}>
          <Network />
          Relationship
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void choose({ kind: "event" })}>
          <Clock />
          Timeline event
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void choose(newMap())}>
          <MapPinned />
          Map
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void choose(newArticle())}>
          <ScrollText />
          Lore article
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void choose({ kind: "work" })}>
          <BookOpen />
          Work
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link href={newPlotlineHref(projectSlug)} />}>
          <Spline />
          Plotline
        </DropdownMenuItem>
        {hasQuests && (
          <DropdownMenuItem onClick={() => void choose({ kind: "quest" })}>
            <QuestIcon />
            Quest
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
