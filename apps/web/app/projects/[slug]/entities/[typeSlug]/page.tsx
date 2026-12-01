"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { Button } from "@loreum/ui/button";
import { CreateEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { Plus, Box, PackageOpen } from "lucide-react";
import { LoadFailure } from "@/components/load-failure";
import { EntityList, ListHeader } from "@/components/workspace/entity-list";
import type { Entity, ItemType as SharedItemType } from "@loreum/types";

type ItemType = Pick<SharedItemType, "id" | "name" | "slug" | "description">;

/**
 * Reserved slug for items that belong to no custom type. Without a page of
 * their own such items appear in no list at all, since every other item list is
 * scoped to a type.
 */
const UNTYPED_SLUG = "items";

const UNTYPED_TYPE: ItemType = {
  id: "",
  name: "Untyped items",
  slug: UNTYPED_SLUG,
  description: "Items that do not belong to any custom type",
};

export default function CustomTypePage() {
  const params = useParams<{ slug: string; typeSlug: string }>();
  const router = useRouter();
  const untyped = params.typeSlug === UNTYPED_SLUG;
  const Icon = untyped ? PackageOpen : Box;
  const [itemType, setItemType] = useState<ItemType | null>(null);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    const entitiesUrl = `/projects/${params.slug}/entities?type=ITEM&itemType=${
      untyped ? "none" : encodeURIComponent(params.typeSlug)
    }`;

    Promise.all([
      untyped
        ? Promise.resolve<ItemType[]>([])
        : api<ItemType[]>(`/projects/${params.slug}/entity-types`),
      api<Entity[]>(entitiesUrl),
    ])
      .then(([types, items]) => {
        if (untyped) {
          setItemType(UNTYPED_TYPE);
          setEntities(items);
          return;
        }
        const match = types.find((t) => t.slug === params.typeSlug);
        if (!match) {
          router.replace(`/projects/${params.slug}`);
          return;
        }
        setItemType(match);
        setEntities(items);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load this type",
        );
      })
      .finally(() => setLoading(false));
  }, [params.slug, params.typeSlug, router, untyped, attempt]);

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

  if (!itemType) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Type not found</p>
      </div>
    );
  }

  const singular = itemType.name.toLowerCase().replace(/s$/, "");
  const newButton = !untyped && (
    <Button onClick={() => setDialogOpen(true)}>
      <Plus />
      New {singular}
    </Button>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <ListHeader
        eyebrow={untyped ? "Entities" : "Custom type"}
        title={itemType.name}
        description={itemType.description || `${itemType.name} in your world.`}
        count={entities.length}
        actions={newButton || undefined}
      />

      <div className="mt-8">
        {entities.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
            <Icon className="mb-4 size-10 text-muted-foreground" />
            <p className="mb-1 text-lg font-medium">
              {untyped
                ? "Nothing untyped"
                : `No ${itemType.name.toLowerCase()} yet`}
            </p>
            <p className="mb-6 text-sm text-muted-foreground">
              {untyped
                ? "Every item in this world belongs to a type."
                : "Create your first one."}
            </p>
            {newButton}
          </div>
        ) : (
          <EntityList
            icon={Icon}
            noun={itemType.name.toLowerCase()}
            rows={entities.map((entity) => ({
              id: entity.id,
              href: `/projects/${params.slug}/entities/${params.typeSlug}/${entity.slug}`,
              name: entity.name,
              summary: entity.summary ?? null,
              imageUrl: entity.imageUrl ?? null,
              facts: [],
            }))}
          />
        )}
      </div>

      <CreateEntityDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        projectSlug={params.slug}
        defaultType="ITEM"
        itemTypeId={itemType.id}
        onCreated={handleCreated}
      />
    </div>
  );
}
