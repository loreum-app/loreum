"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { api, ApiError } from "@/lib/api";
import { Button, buttonVariants } from "@loreum/ui/button";
import { CreateEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { designerPath } from "@/lib/sheet-designer";
import { Plus, PackageOpen } from "lucide-react";
import { LoadFailure } from "@/components/load-failure";
import { EntityList, ListHeader } from "@/components/workspace/entity-list";
import { EntityTypeIcon } from "@/components/entity-type-icon";
import { entityTypeIcon } from "@/lib/entity-type-icons";
import { singularTypeName } from "@/lib/type-noun";
import { chartHref } from "@/lib/relationship-chart";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useWorldReadOnly } from "@/lib/project-context";
import {
  formatFieldValue,
  isEmptyFieldValue,
  orderFieldsBySection,
} from "@/lib/field-values";
import type { Entity, ItemType as SharedItemType } from "@loreum/types";

type ItemType = Pick<
  SharedItemType,
  "id" | "name" | "slug" | "description" | "icon" | "color" | "fieldSchema"
>;

/** How many field values a row shows as chips. */
const ROW_FACTS = 3;

/**
 * Short facts for a row: the first filled values in display order, skipping
 * long text and entity references, e.g. "Ammo: 240 rounds".
 */
function rowFacts(itemType: ItemType, entity: Entity): string[] {
  const values = entity.item?.fields ?? {};
  return orderFieldsBySection(itemType.fieldSchema)
    .filter((f) => f.type !== "textarea" && f.type !== "entity_ref")
    .filter((f) => !isEmptyFieldValue(values[f.key]))
    .slice(0, ROW_FACTS)
    .map((f) => `${f.label}: ${formatFieldValue(f, values[f.key])}`);
}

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
  icon: null,
  color: null,
  fieldSchema: [],
};

export default function CustomTypePage() {
  const params = useRouteParams<{ slug: string; typeSlug: string }>();
  const router = useRouter();
  const untyped = params.typeSlug === UNTYPED_SLUG;
  const { types, error: typesError, reload: reloadTypes } = useCustomTypes();
  const itemType: ItemType | null = untyped
    ? UNTYPED_TYPE
    : (types?.find((t) => t.slug === params.typeSlug) ?? null);
  const [entities, setEntities] = useState<Entity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const readOnly = useWorldReadOnly();

  // A slug that names no type, once the types have loaded, leads home.
  const unknownType = !untyped && types !== null && !itemType;
  useEffect(() => {
    if (unknownType) router.replace(`/projects/${params.slug}`);
  }, [unknownType, params.slug, router]);

  useEffect(() => {
    let stale = false;
    api<Entity[]>(
      `/projects/${params.slug}/entities?type=ITEM&itemType=${
        untyped ? "none" : encodeURIComponent(params.typeSlug)
      }`,
    )
      .then((items) => {
        if (stale) return;
        setEntities(items);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (stale) return;
        setLoadError(
          err instanceof ApiError ? err.message : "Couldn't load this type",
        );
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [params.slug, params.typeSlug, untyped, attempt]);

  const handleCreated = (entity: Entity) => {
    setEntities((prev) =>
      [...prev, entity].sort((a, b) => a.name.localeCompare(b.name)),
    );
    setDialogOpen(false);
  };

  const typesFailed = !untyped && types === null && typesError !== null;
  if (loading || (!untyped && types === null && !typesFailed)) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  }

  if (loadError || typesFailed) {
    return (
      <LoadFailure
        message={loadError ?? typesError ?? "Couldn't load this type"}
        onRetry={() => {
          setLoading(true);
          setAttempt((n) => n + 1);
          if (typesFailed) reloadTypes();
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

  const Icon = untyped ? PackageOpen : entityTypeIcon(itemType.icon);
  const singular = singularTypeName(itemType.name);
  const newButton = !untyped && !readOnly && (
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
        icon={
          !untyped && (
            <EntityTypeIcon
              icon={itemType.icon}
              color={itemType.color}
              className="size-7"
            />
          )
        }
        actions={
          untyped || readOnly ? undefined : (
            <>
              <Link
                href={designerPath(params.slug, itemType.slug)}
                className={buttonVariants({ variant: "outline" })}
              >
                Fields and sheet
              </Link>
              <Link
                href={chartHref(params.slug, itemType.slug)}
                title="See and draw what needs what, for skill trees and tech trees"
                className={buttonVariants({ variant: "outline" })}
              >
                Chart
              </Link>
              {newButton}
            </>
          )
        }
      />

      <div className="mt-8">
        {entities.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
            {untyped ? (
              <PackageOpen className="mb-4 size-10 text-muted-foreground" />
            ) : (
              <EntityTypeIcon
                icon={itemType.icon}
                color={itemType.color}
                className="mb-4 size-10 text-muted-foreground"
              />
            )}
            <p className="mb-1 text-lg font-medium">
              {untyped
                ? "Nothing untyped"
                : `No ${itemType.name.toLowerCase()} yet`}
            </p>
            {(untyped || !readOnly) && (
              <p className="mb-6 text-sm text-muted-foreground">
                {untyped
                  ? "Every item in this world belongs to a type."
                  : "Create your first one."}
              </p>
            )}
            {newButton}
          </div>
        ) : (
          <EntityList
            icon={Icon}
            iconColor={itemType.color}
            noun={itemType.name.toLowerCase()}
            rows={entities.map((entity) => ({
              id: entity.id,
              href: `/projects/${params.slug}/entities/${params.typeSlug}/${entity.slug}`,
              name: entity.name,
              names: entity.names ?? [],
              summary: entity.summary ?? null,
              imageUrl: entity.imageUrl ?? null,
              imageCrop: entity.imageCrop ?? null,
              facts: rowFacts(itemType, entity),
              secret: entity.secret,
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
