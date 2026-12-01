"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import {
  EntityTags,
  RelationshipsSection,
  TimelineSection,
  LoreSection,
  RichTextSection,
  mergeRelationships,
} from "../../_components/entity-sections";
import { HistorySection } from "@/components/history-section";
import { LinkedFromSection } from "@/components/references/linked-from";
import { LoadFailure } from "@/components/load-failure";
import { EntityHeader } from "@/components/workspace/entity-header";
import { EntityRecord } from "@/components/workspace/entity-record";
import { EntityGallery } from "@/components/workspace/entity-gallery";
import type { GalleryImage } from "@loreum/types";
import { EntityFacts, type FieldConfig } from "@/components/entity-facts";
import { Box, PackageOpen } from "lucide-react";

/** Select needs a non-empty value, so "untyped" stands in for a null type. */
const UNTYPED_VALUE = "__untyped__";
const UNTYPED_TYPE_SLUG = "items";

interface FieldSchema {
  key: string;
  label: string;
  type: string;
  options?: string[];
}

interface EntityHub {
  id: string;
  name: string;
  slug: string;
  type: string;
  summary: string | null;
  description: string | null;
  backstory: string | null;
  secrets: string | null;
  notes: string | null;
  imageUrl: string | null;
  gallery: GalleryImage[];
  item: {
    itemTypeId: string | null;
    fields: Record<string, unknown>;
    itemType: {
      id: string;
      name: string;
      slug: string;
      fieldSchema: FieldSchema[];
    } | null;
  } | null;
  sourceRelationships: {
    id: string;
    label: string;
    description: string | null;
    bidirectional: boolean;
    targetEntity: { id: string; name: string; slug: string; type: string };
  }[];
  targetRelationships: {
    id: string;
    label: string;
    description: string | null;
    bidirectional: boolean;
    sourceEntity: { id: string; name: string; slug: string; type: string };
  }[];
  timelineEventEntities: {
    timelineEvent: {
      id: string;
      name: string;
      date: string;
      significance: string;
    };
  }[];
  loreArticleEntities: {
    loreArticle: {
      id: string;
      title: string;
      slug: string;
      category: string | null;
    };
  }[];
  entityTags: { tag: { id: string; name: string; color: string | null } }[];
}

const TYPE_ROUTE: Record<string, string> = {
  CHARACTER: "entities/characters",
  LOCATION: "entities/locations",
  ORGANIZATION: "entities/organizations",
};

export default function ItemDetailPage() {
  const params = useParams<{
    slug: string;
    typeSlug: string;
    entitySlug: string;
  }>();
  const router = useRouter();
  const [entity, setEntity] = useState<EntityHub | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  // Bumped after a save so the history list shows the new entry.
  const [historyKey, setHistoryKey] = useState(0);
  // Bumped to refetch after a relationship is edited or deleted.
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editName, setEditName] = useState("");
  const [editSummary, setEditSummary] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editBackstory, setEditBackstory] = useState("");
  const [editSecrets, setEditSecrets] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editFields, setEditFields] = useState<Record<string, string>>({});
  const [itemTypes, setItemTypes] = useState<
    { id: string; name: string; slug: string }[]
  >([]);
  const [editItemTypeId, setEditItemTypeId] = useState<string>(UNTYPED_VALUE);

  useEffect(() => {
    api<{ id: string; name: string; slug: string }[]>(
      `/projects/${params.slug}/entity-types`,
    )
      .then(setItemTypes)
      .catch(() => setItemTypes([]));
  }, [params.slug]);

  useEffect(() => {
    api<EntityHub>(`/projects/${params.slug}/entities/${params.entitySlug}`)
      .then((data) => {
        if (data.type !== "ITEM") {
          router.replace(
            `/projects/${params.slug}/${TYPE_ROUTE[data.type] ?? "entities"}/${data.slug}`,
          );
          return;
        }
        setEntity(data);
        setLoadError(null);
        setNotFound(false);
      })
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setLoadError(
            err instanceof ApiError ? err.message : "Couldn't load this entity",
          );
        }
      })
      .finally(() => setLoading(false));
  }, [params.slug, params.entitySlug, router, reloadKey]);

  const startEditing = () => {
    if (!entity) return;
    setEditName(entity.name);
    setEditSummary(entity.summary ?? "");
    setEditDescription(entity.description ?? "");
    setEditBackstory(entity.backstory ?? "");
    setEditSecrets(entity.secrets ?? "");
    setEditNotes(entity.notes ?? "");
    const parsed =
      typeof entity.item?.fields === "string"
        ? JSON.parse(entity.item.fields)
        : (entity.item?.fields ?? {});
    setEditFields(
      Object.fromEntries(
        Object.entries(parsed).map(([k, v]) => [k, String(v ?? "")]),
      ),
    );
    setEditItemTypeId(entity.item?.itemTypeId ?? UNTYPED_VALUE);
    setEditing(true);
  };

  const handleSave = async () => {
    if (!entity) return;
    setSaving(true);
    setError(null);
    try {
      const fieldsPayload: Record<string, string> = {};
      for (const [k, v] of Object.entries(editFields))
        fieldsPayload[k] = v.trim();
      const updated = await api<EntityHub>(
        `/projects/${params.slug}/entities/${entity.slug}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: editName.trim(),
            summary: editSummary.trim() || null,
            description: editDescription.trim() || null,
            backstory: editBackstory.trim() || null,
            secrets: editSecrets.trim() || null,
            notes: editNotes.trim() || null,
            item: {
              fields: fieldsPayload,
              itemTypeId:
                editItemTypeId === UNTYPED_VALUE ? null : editItemTypeId,
            },
          }),
        },
      );
      setEntity(updated);
      setEditing(false);
      setHistoryKey((k) => k + 1);
      // Moving the item to another type moves its page too.
      const nextTypeSlug = updated.item?.itemType?.slug ?? UNTYPED_TYPE_SLUG;
      if (
        updated.slug !== params.entitySlug ||
        nextTypeSlug !== params.typeSlug
      )
        router.replace(
          `/projects/${params.slug}/entities/${nextTypeSlug}/${updated.slug}`,
        );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!entity) return;
    // Errors propagate to the confirmation dialog, which shows them.
    await api(`/projects/${params.slug}/entities/${entity.slug}`, {
      method: "DELETE",
    });
    router.push(`/projects/${params.slug}/entities/${params.typeSlug}`);
  };

  if (loading)
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Loading...</p>
      </div>
    );
  if (loadError && !entity)
    return (
      <LoadFailure
        message={loadError}
        onRetry={() => {
          setLoading(true);
          setReloadKey((k) => k + 1);
        }}
      />
    );
  if (notFound || !entity)
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Item not found</p>
      </div>
    );

  const parsedFields =
    typeof entity.item?.fields === "string"
      ? JSON.parse(entity.item.fields)
      : (entity.item?.fields ?? {});
  const rawSchema = entity.item?.itemType?.fieldSchema;
  const schemaArr: FieldSchema[] = Array.isArray(rawSchema)
    ? rawSchema
    : typeof rawSchema === "string"
      ? JSON.parse(rawSchema)
      : [];
  const allRelationships = mergeRelationships(
    entity.sourceRelationships,
    entity.targetRelationships,
  );

  // Schema fields first, then any stored values whose field was since removed
  // from the type, so no saved data is hidden.
  const detailFields: FieldConfig[] = [
    ...schemaArr.map((field) => ({
      key: field.key,
      label: field.label || field.key,
      type: "text" as const,
    })),
    ...Object.keys(parsedFields)
      .filter((key) => !schemaArr.some((field) => field.key === key))
      .map((key) => ({ key, label: key, type: "text" as const })),
  ];
  const typeName = entity.item?.itemType?.name ?? "Item";

  return (
    <EntityRecord
      railLabel="Details"
      gallery={
        <EntityGallery
          projectSlug={params.slug}
          entitySlug={entity.slug}
          entityName={entity.name}
          icon={entity.item?.itemType ? Box : PackageOpen}
          gallery={entity.gallery}
          editing={editing}
          onChange={(gallery) => {
            setEntity((current) => current && { ...current, gallery });
            setHistoryKey((k) => k + 1);
          }}
        />
      }
      header={
        <EntityHeader
          kind={typeName}
          name={entity.name}
          editName={editName}
          onEditNameChange={setEditName}
          editing={editing}
          saving={saving}
          onEdit={startEditing}
          onSave={handleSave}
          onCancel={() => {
            setEditing(false);
            setError(null);
          }}
          onDelete={handleDelete}
          error={error}
          lede={
            <RichTextSection
              title="Summary"
              value={entity.summary}
              editing={editing}
              editValue={editSummary}
              onEditChange={setEditSummary}
              rows={3}
              placeholder="A brief summary..."
              isSummary
            />
          }
          tags={<EntityTags tags={entity.entityTags} />}
        />
      }
      rail={
        <>
          {editing && (
            <div className="space-y-1 border-b p-4">
              <Label htmlFor="item-type">Type</Label>
              <Select
                value={editItemTypeId}
                onValueChange={(v) => v && setEditItemTypeId(v)}
              >
                <SelectTrigger id="item-type" className="w-full">
                  <SelectValue>
                    {editItemTypeId === UNTYPED_VALUE
                      ? "No type"
                      : (itemTypes.find((t) => t.id === editItemTypeId)?.name ??
                        "No type")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNTYPED_VALUE}>No type</SelectItem>
                  {itemTypes.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <EntityFacts
            fields={detailFields}
            values={
              editing
                ? editFields
                : Object.fromEntries(
                    Object.entries(parsedFields).map(([k, v]) => [
                      k,
                      v ? String(v) : null,
                    ]),
                  )
            }
            editing={editing}
            onChange={(key, value) =>
              setEditFields((prev) => ({ ...prev, [key]: value }))
            }
          />
        </>
      }
    >
      <RichTextSection
        title="Description"
        value={entity.description}
        editing={editing}
        editValue={editDescription}
        onEditChange={setEditDescription}
        placeholder="Detailed description..."
      />
      <RichTextSection
        title="Backstory"
        value={entity.backstory}
        editing={editing}
        editValue={editBackstory}
        onEditChange={setEditBackstory}
        placeholder="Item history..."
      />
      <RelationshipsSection
        relationships={allRelationships}
        projectSlug={params.slug}
        onChanged={() => setReloadKey((k) => k + 1)}
      />
      <TimelineSection
        events={entity.timelineEventEntities}
        projectSlug={params.slug}
      />
      <LoreSection
        articles={entity.loreArticleEntities}
        projectSlug={params.slug}
      />
      <RichTextSection
        title="Secrets"
        value={entity.secrets}
        editing={editing}
        editValue={editSecrets}
        onEditChange={setEditSecrets}
        rows={4}
        placeholder="Hidden information..."
        privateNote="Private. Never shown on the public wiki."
      />
      <RichTextSection
        title="Notes"
        value={entity.notes}
        editing={editing}
        editValue={editNotes}
        onEditChange={setEditNotes}
        rows={4}
        placeholder="Personal notes..."
      />

      <LinkedFromSection
        projectSlug={params.slug}
        targetModel="Entity"
        targetId={entity.id}
        reloadKey={historyKey}
      />

      <HistorySection
        projectSlug={params.slug}
        targetModel="Entity"
        targetId={entity.id}
        reloadKey={historyKey}
        onUndone={() => setReloadKey((k) => k + 1)}
      />
    </EntityRecord>
  );
}
