"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { Button } from "@loreum/ui/button";
import { CreateEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { EntityFieldSchemaDialog } from "@/components/dialogs/entity-field-schema-dialog";
import { LoadFailure } from "@/components/load-failure";
import { EntityList, ListHeader } from "@/components/workspace/entity-list";
import { Plus, Users } from "lucide-react";
import type { Entity } from "@loreum/types";

export default function CharactersPage() {
  const params = useParams<{ slug: string }>();
  const [characters, setCharacters] = useState<Entity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [schemaDialogOpen, setSchemaDialogOpen] = useState(false);

  useEffect(() => {
    let stale = false;
    api<Entity[]>(`/projects/${params.slug}/entities?type=CHARACTER`)
      .then((data) => {
        if (stale) return;
        setCharacters(data);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load characters",
        );
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [params.slug, attempt]);

  const handleCreated = (entity: Entity) => {
    setCharacters((prev) =>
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
      New character
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow="Entities"
        title="Characters"
        description="The people, AIs, and beings in your world."
        count={characters.length}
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
        {characters.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
            <Users className="mb-4 size-10 text-muted-foreground" />
            <p className="mb-1 text-lg font-medium">No characters yet</p>
            <p className="mb-6 text-sm text-muted-foreground">
              Create your first character to start populating your world.
            </p>
            {newButton}
          </div>
        ) : (
          <EntityList
            icon={Users}
            noun="characters"
            rows={characters.map((entity) => ({
              id: entity.id,
              href: `/projects/${params.slug}/entities/characters/${entity.slug}`,
              name: entity.name,
              summary: entity.summary ?? null,
              imageUrl: entity.imageUrl ?? null,
              facts: [entity.character?.role, entity.character?.species].filter(
                (fact): fact is string => Boolean(fact),
              ),
            }))}
          />
        )}
      </div>

      <CreateEntityDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        projectSlug={params.slug}
        defaultType="CHARACTER"
        onCreated={handleCreated}
      />

      <EntityFieldSchemaDialog
        open={schemaDialogOpen}
        onOpenChange={setSchemaDialogOpen}
        projectSlug={params.slug}
        entityType="CHARACTER"
        entityTypeLabel="Characters"
      />
    </div>
  );
}
