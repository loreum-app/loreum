"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { Plus } from "lucide-react";
import type { Entity } from "@loreum/types";
import { api, ApiError } from "@/lib/api";
import { Button } from "@loreum/ui/button";
import { CreateEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { EntityFieldSchemaDialog } from "@/components/dialogs/entity-field-schema-dialog";
import { LoadFailure } from "@/components/load-failure";
import { EntityList, ListHeader } from "@/components/workspace/entity-list";

type BuiltInType = "CHARACTER" | "LOCATION" | "ORGANIZATION";

const ROUTE: Record<BuiltInType, string> = {
  CHARACTER: "characters",
  LOCATION: "locations",
  ORGANIZATION: "organizations",
};

/**
 * List page for a built-in entity type: header with the custom field and
 * create actions, a filterable list, and an empty state.
 */
export function BuiltInEntityList({
  type,
  title,
  singular,
  description,
  emptyHint,
  icon: Icon,
  facts,
}: {
  type: BuiltInType;
  /** Plural, e.g. "Characters". */
  title: string;
  /** Lowercase singular, e.g. "character". */
  singular: string;
  description: string;
  emptyHint: string;
  icon: LucideIcon;
  /** Short facts shown as chips on each row, e.g. role and species. */
  facts: (entity: Entity) => (string | null | undefined)[];
}) {
  const params = useParams<{ slug: string }>();
  const [entities, setEntities] = useState<Entity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [schemaDialogOpen, setSchemaDialogOpen] = useState(false);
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
        actions={
          <>
            <Button variant="outline" onClick={() => setSchemaDialogOpen(true)}>
              Custom fields
            </Button>
            {newButton}
          </>
        }
      />

      <div className="mt-8">
        {entities.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
            <Icon className="mb-4 size-10 text-muted-foreground" />
            <p className="mb-1 text-lg font-medium">No {noun} yet</p>
            <p className="mb-6 text-sm text-muted-foreground">{emptyHint}</p>
            {newButton}
          </div>
        ) : (
          <EntityList
            icon={Icon}
            noun={noun}
            rows={entities.map((entity) => ({
              id: entity.id,
              href: `/projects/${params.slug}/entities/${ROUTE[type]}/${entity.slug}`,
              name: entity.name,
              summary: entity.summary ?? null,
              imageUrl: entity.imageUrl ?? null,
              facts: facts(entity).filter((fact): fact is string =>
                Boolean(fact),
              ),
            }))}
          />
        )}
      </div>

      <CreateEntityDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        projectSlug={params.slug}
        defaultType={type}
        onCreated={handleCreated}
      />

      <EntityFieldSchemaDialog
        open={schemaDialogOpen}
        onOpenChange={setSchemaDialogOpen}
        projectSlug={params.slug}
        target={{ kind: "builtIn", entityType: type }}
        entityTypeLabel={title}
      />
    </div>
  );
}
