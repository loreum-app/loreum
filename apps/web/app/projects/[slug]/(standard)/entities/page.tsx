"use client";

import { cn } from "@/lib/utils";
import { tileGridClass } from "@/lib/tile-grid";
import { TileGridFillers } from "@/components/tile-grid-fillers";
import { useEffect, useState } from "react";
import { useRouteParams } from "@/lib/use-route-params";
import Link from "next/link";
import { Building2, MapPin, Plus, Users, type LucideIcon } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { AddEntityTypeDialog } from "@/components/dialogs/add-entity-type-dialog";
import { entityTypeIcon } from "@/lib/entity-type-icons";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { useQuestsAvailable } from "@/lib/quests/use-quests-available";
import type { ProjectSummaryResponse } from "@loreum/types";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useBuiltInTypeColors } from "@/lib/built-in-type-colors-context";
import { api, ApiError } from "@/lib/api";
import { BUILT_IN_TYPE_DESCRIPTIONS } from "@/lib/entity-label";
import { SignalDot } from "@/components/signal-panel";

interface TypeTile {
  href: string;
  name: string;
  description: string | null;
  count: number;
  Icon: LucideIcon;
  color?: string | null;
}

/**
 * Overview of every entity type in a project: the three built-in types and
 * any custom types, each with how many entities it holds. This is the target
 * of the "Entities" breadcrumb and the mobile bottom bar.
 */
export default function EntitiesOverviewPage() {
  const params = useRouteParams<{ slug: string }>();
  const [summary, setSummary] = useState<ProjectSummaryResponse | null>(null);
  const { types, reload: reloadTypes } = useCustomTypes();
  const customTypes = types ?? [];
  const { colors: builtInColors } = useBuiltInTypeColors();
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const readOnly = useWorldReadOnly();
  const { project } = useProject();
  const hasQuests = useQuestsAvailable(params.slug, project.kind);

  // Entity counts change with every write elsewhere, so the shared type list
  // is refreshed for its counts whenever this page opens.
  useEffect(() => {
    reloadTypes();
  }, [reloadTypes]);

  useEffect(() => {
    let stale = false;
    api<ProjectSummaryResponse>(`/projects/${params.slug}/summary`)
      .then((projectSummary) => {
        if (stale) return;
        setSummary(projectSummary);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setError(
          err instanceof ApiError ? err.message : "Couldn't load entities.",
        );
      });
    return () => {
      stale = true;
    };
  }, [params.slug]);

  const base = `/projects/${params.slug}/entities`;
  const counts = summary?.counts.entities ?? {};

  const tiles: TypeTile[] = [
    {
      href: `${base}/characters`,
      name: "Characters",
      description: BUILT_IN_TYPE_DESCRIPTIONS.CHARACTER,
      count: counts.CHARACTER ?? 0,
      Icon: Users,
      color: builtInColors?.CHARACTER,
    },
    {
      href: `${base}/locations`,
      name: "Locations",
      description: BUILT_IN_TYPE_DESCRIPTIONS.LOCATION,
      count: counts.LOCATION ?? 0,
      Icon: MapPin,
      color: builtInColors?.LOCATION,
    },
    {
      href: `${base}/organizations`,
      name: "Organizations",
      description: BUILT_IN_TYPE_DESCRIPTIONS.ORGANIZATION,
      count: counts.ORGANIZATION ?? 0,
      Icon: Building2,
      color: builtInColors?.ORGANIZATION,
    },
    ...customTypes.map((type) => ({
      href: `${base}/${type.slug}`,
      name: type.name,
      description: type.description,
      count: type._count.items,
      Icon: entityTypeIcon(type.icon),
      color: type.color,
    })),
  ];

  return (
    <>
      <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
        <SignalDot />
        {summary?.name ?? "Project"}
      </p>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl tracking-[-0.035em]">Entities</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Every kind of thing in your world, and how many of each.
          </p>
        </div>
        {!readOnly && (
          <Button
            variant="outline"
            className="self-start sm:self-auto"
            onClick={() => setAdding(true)}
          >
            <Plus />
            Add a type
          </Button>
        )}
      </div>

      {error ? (
        <p role="alert" className="mt-10 text-sm text-destructive">
          {error}
        </p>
      ) : !summary ? (
        <p className="mt-10 text-sm text-muted-foreground">Loading...</p>
      ) : (
        <ul
          className={cn(
            "mt-10 grid gap-px overflow-hidden rounded-xl border bg-border",
            tileGridClass(tiles.length),
          )}
        >
          {tiles.map(({ href, name, description, count, Icon, color }) => (
            <li key={href} className="bg-card">
              <Link
                href={href}
                className="group flex h-full flex-col gap-6 p-6 transition-colors hover:bg-muted/50"
              >
                <div className="flex items-start justify-between">
                  <span
                    className="flex size-10 items-center justify-center rounded-lg border bg-background text-muted-foreground transition-[color,box-shadow] group-hover:text-foreground group-hover:shadow-[0_0_18px_-6px_var(--signal)]"
                    style={color ? { color } : undefined}
                  >
                    <Icon className="size-4" />
                  </span>
                  <span className="font-display text-3xl font-semibold tracking-[-0.04em] tabular-nums">
                    {count}
                  </span>
                </div>
                <div>
                  <p className="font-display text-lg font-semibold tracking-[-0.02em]">
                    {name}
                  </p>
                  {description && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {description}
                    </p>
                  )}
                </div>
              </Link>
            </li>
          ))}
          <TileGridFillers count={tiles.length} />
        </ul>
      )}
      <AddEntityTypeDialog
        open={adding}
        onOpenChange={setAdding}
        projectSlug={params.slug}
        hasQuests={hasQuests}
      />
    </>
  );
}
