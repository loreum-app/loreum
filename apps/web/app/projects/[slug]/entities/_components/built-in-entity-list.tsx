"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import type { LucideIcon } from "lucide-react";
import { Plus } from "lucide-react";
import type { BuiltInEntityType, Entity } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { Button, buttonVariants } from "@loreum/ui/button";
import { Checkbox } from "@loreum/ui/checkbox";
import { Label } from "@loreum/ui/label";
import { CreateEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { EditBuiltInTypeDialog } from "@/components/dialogs/edit-built-in-type-dialog";
import { useBuiltInTypeColor } from "@/lib/built-in-type-colors-context";
import { useWorldReadOnly } from "@/lib/project-context";
import { designerPath, entityTypeRoute } from "@/lib/sheet-designer";
import { useMembership } from "@/lib/members";
import { LoadFailure } from "@/components/load-failure";
import { EntityList, ListHeader } from "@/components/workspace/entity-list";
import { MissingFilterNotice } from "@/components/workspace/missing-filter-notice";

const ROUTE: Record<BuiltInEntityType, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
};

/**
 * List page for a built-in entity type: header with the type, custom field,
 * and create actions, a filterable list, and an empty state. The type's icon
 * is drawn in the color chosen for it, as a custom type's is.
 */
export function BuiltInEntityList({
  type,
  title,
  singular,
  description,
  emptyHint,
  icon: Icon,
  facts,
  hiddenByDefault,
}: {
  type: BuiltInEntityType;
  /** Plural, e.g. "Characters". */
  title: string;
  /** Lowercase singular, e.g. "character". */
  singular: string;
  description: string;
  emptyHint: string;
  icon: LucideIcon;
  /** Short facts shown as chips on each row, e.g. role and species. */
  facts: (entity: Entity) => (string | null | undefined)[];
  /**
   * Entities the list leaves out until the reader turns on the toggle, such
   * as waypoints among locations.
   */
  hiddenByDefault?: {
    matches: (entity: Entity) => boolean;
    /** The toggle's label, e.g. "Show waypoints". */
    toggleLabel: string;
  };
}) {
  const params = useRouteParams<{ slug: string }>();
  const [entities, setEntities] = useState<Entity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [typeDialogOpen, setTypeDialogOpen] = useState(false);
  /** The kind the list shows; "" for every entity, NO_KIND for none. */
  const [kindFilter, setKindFilter] = useState("");
  const readOnly = useWorldReadOnly();
  const membership = useMembership();
  const yours = new Set(
    membership?.role === "PLAYER" ? membership.characters.map((c) => c.id) : [],
  );
  const [showHidden, setShowHidden] = useState(false);
  // The Dashboard links here for the entities that have no description.
  const undescribedOnly = useSearchParams().get("missing") === "description";
  const iconColor = useBuiltInTypeColor(type);
  const iconStyle = iconColor ? { color: iconColor } : undefined;
  const noun = title.toLowerCase();

  useEffect(() => {
    let stale = false;
    api<Entity[]>(`/projects/${params.slug}/entities?type=${type}`)
      .then((data) => {
        if (stale) return;
        setEntities(data);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError ? err.message : `Couldn't load ${noun}`,
        );
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [params.slug, type, noun, attempt]);

  const handleCreated = (entity: Entity) => {
    setEntities((prev) =>
      [...prev, entity].sort((a, b) => a.name.localeCompare(b.name)),
    );
    setDialogOpen(false);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <LoadFailure
        message={loadError}
        onRetry={() => {
          setLoading(true);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  const kinds = [
    ...new Set(entities.map((e) => e.kind).filter((k): k is string => !!k)),
  ].sort((a, b) => a.localeCompare(b));
  const hiddenCount = hiddenByDefault
    ? entities.filter(hiddenByDefault.matches).length
    : 0;
  const shown = entities.filter(
    (e) =>
      (showHidden || !hiddenByDefault?.matches(e)) &&
      (!undescribedOnly || !e.description) &&
      (kindFilter === ""
        ? true
        : kindFilter === NO_KIND
          ? !e.kind
          : e.kind === kindFilter),
  );

  const newButton = (
    <Button onClick={() => setDialogOpen(true)}>
      <Plus />
      New {singular}
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Entities"
        title={title}
        description={description}
        count={entities.length}
        icon={<Icon aria-hidden className="size-7" style={iconStyle} />}
        actions={
          readOnly ? undefined : (
            <>
              <Button variant="outline" onClick={() => setTypeDialogOpen(true)}>
                Edit type
              </Button>
              <Link
                href={designerPath(params.slug, entityTypeRoute(type))}
                className={buttonVariants({ variant: "outline" })}
              >
                Fields and sheet
              </Link>
              {newButton}
            </>
          )
        }
      />

      <div className="mt-8">
        {entities.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
            <Icon
              aria-hidden
              className="mb-4 size-10 text-muted-foreground"
              style={iconStyle}
            />
            <p className="mb-1 text-lg font-medium">No {noun} yet</p>
            {!readOnly && (
              <>
                <p className="mb-6 text-sm text-muted-foreground">
                  {emptyHint}
                </p>
                {newButton}
              </>
            )}
          </div>
        ) : (
          <>
            {kinds.length > 0 && (
              <div
                role="group"
                aria-label="Filter by kind"
                className="mb-4 flex flex-wrap gap-1.5"
              >
                {(
                  [
                    ["", "All"],
                    ...kinds.map((k) => [k, k]),
                    [NO_KIND, "No kind"],
                  ] as [string, string][]
                ).map(([value, label]) => (
                  <Button
                    key={value}
                    type="button"
                    size="sm"
                    variant={kindFilter === value ? "default" : "outline"}
                    aria-pressed={kindFilter === value}
                    onClick={() => setKindFilter(value)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            )}
            {hiddenByDefault && hiddenCount > 0 && (
              <div className="mb-4 flex items-center gap-2">
                <Checkbox
                  id="entity-list-show-hidden"
                  checked={showHidden}
                  onCheckedChange={(checked) => setShowHidden(checked === true)}
                />
                <Label
                  htmlFor="entity-list-show-hidden"
                  className="font-normal"
                >
                  {hiddenByDefault.toggleLabel} ({hiddenCount})
                </Label>
              </div>
            )}
            {undescribedOnly && (
              <MissingFilterNotice
                noun={noun}
                missing="description"
                found={shown.length}
                allHref={`/projects/${params.slug}/entities/${ROUTE[type]}`}
              />
            )}
            {(shown.length > 0 || !undescribedOnly) && (
              <EntityList
                icon={Icon}
                iconColor={iconColor}
                noun={noun}
                rows={shown.map((entity) => ({
                  id: entity.id,
                  href: `/projects/${params.slug}/entities/${ROUTE[type]}/${entity.slug}`,
                  name: entity.name,
                  names: entity.names ?? [],
                  summary: entity.summary ?? null,
                  imageUrl: entity.imageUrl ?? null,
                  imageCrop: entity.imageCrop ?? null,
                  facts: [entity.kind, ...facts(entity)].filter(
                    (fact): fact is string => Boolean(fact),
                  ),
                  secret: entity.secret,
                  yours: yours.has(entity.id),
                }))}
              />
            )}
          </>
        )}
      </div>

      <CreateEntityDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        projectSlug={params.slug}
        defaultType={type}
        onCreated={handleCreated}
      />

      <EditBuiltInTypeDialog
        open={typeDialogOpen}
        onOpenChange={setTypeDialogOpen}
        projectSlug={params.slug}
        entityType={type}
        title={title}
        icon={Icon}
      />
    </div>
  );
}

/** The kind filter's value for entities without a kind. */
const NO_KIND = "__none__";
