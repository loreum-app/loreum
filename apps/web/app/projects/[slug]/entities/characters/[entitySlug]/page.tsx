"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import {
  EntityTags,
  RelationshipsSection,
  TimelineSection,
  LoreSection,
  RichTextSection,
  mergeRelationships,
} from "../../_components/entity-sections";
import {
  CustomFieldsSection,
  changedCustomFields,
  type CustomFieldValues,
} from "../../_components/custom-fields-section";
import { LoadFailure } from "@/components/load-failure";
import { HistorySection } from "@/components/history-section";
import { LinkedFromSection } from "@/components/references/linked-from";
import { EntityHeader } from "@/components/workspace/entity-header";
import { SignalPanel } from "@/components/signal-panel";
import { Users } from "lucide-react";
import {
  EntityFieldsCard,
  type FieldConfig,
} from "@/components/entity-fields-card";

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
  character: {
    status: string | null;
    species: string | null;
    age: string | null;
    role: string | null;
    voiceNotes: string | null;
    customFields?: Record<string, unknown>;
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
  entityTags: {
    tag: { id: string; name: string; color: string | null };
  }[];
}

const STATUS_OPTIONS = [
  "alive",
  "deceased",
  "unknown",
  "dormant",
  "distributed",
];
const SPECIES_OPTIONS = ["human", "synth", "ai", "hybrid"];
const ROLE_OPTIONS = [
  "protagonist",
  "antagonist",
  "deuteragonist",
  "supporting",
  "minor",
];

const CHARACTER_FIELDS: FieldConfig[] = [
  {
    key: "status",
    label: "Status",
    type: "select",
    capitalize: true,
    options: STATUS_OPTIONS.map((o) => ({ value: o, label: o })),
    placeholder: "Select status",
  },
  {
    key: "species",
    label: "Species",
    type: "select",
    capitalize: true,
    options: SPECIES_OPTIONS.map((o) => ({ value: o, label: o })),
    placeholder: "Select species",
  },
  {
    key: "age",
    label: "Age",
    type: "text",
    placeholder: "Age or age description",
  },
  {
    key: "role",
    label: "Narrative Role",
    type: "select",
    capitalize: true,
    options: ROLE_OPTIONS.map((o) => ({ value: o, label: o })),
    placeholder: "Select role",
  },
];

const TYPE_ROUTE: Record<string, string> = {
  CHARACTER: "entities/characters",
  LOCATION: "entities/locations",
  ORGANIZATION: "entities/organizations",
  ITEM: "entities/items",
};

export default function CharacterDetailPage() {
  const params = useParams<{ slug: string; entitySlug: string }>();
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
  const [editStatus, setEditStatus] = useState("");
  const [editSpecies, setEditSpecies] = useState("");
  const [editAge, setEditAge] = useState("");
  const [editRole, setEditRole] = useState("");
  const [editVoiceNotes, setEditVoiceNotes] = useState("");
  const [editCustomFields, setEditCustomFields] = useState<CustomFieldValues>(
    {},
  );
  const [customFieldKeys, setCustomFieldKeys] = useState<string[]>([]);

  useEffect(() => {
    api<EntityHub>(`/projects/${params.slug}/entities/${params.entitySlug}`)
      .then((data) => {
        if (data.type !== "CHARACTER") {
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
            err instanceof ApiError ? err.message : "Couldn't load character",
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
    setEditStatus(entity.character?.status ?? "");
    setEditSpecies(entity.character?.species ?? "");
    setEditAge(entity.character?.age ?? "");
    setEditRole(entity.character?.role ?? "");
    setEditVoiceNotes(entity.character?.voiceNotes ?? "");
    setEditCustomFields(entity.character?.customFields ?? {});
    setEditing(true);
  };

  const handleSave = async () => {
    if (!entity) return;
    setSaving(true);
    setError(null);
    const customFields = changedCustomFields(
      customFieldKeys,
      entity.character?.customFields ?? {},
      editCustomFields,
    );
    try {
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
            character: {
              status: editStatus || null,
              species: editSpecies || null,
              age: editAge.trim() || null,
              role: editRole || null,
              voiceNotes: editVoiceNotes.trim() || null,
              ...(Object.keys(customFields).length > 0 && { customFields }),
            },
          }),
        },
      );
      setEntity(updated);
      setEditing(false);
      setHistoryKey((k) => k + 1);
      if (updated.slug !== params.entitySlug) {
        router.replace(
          `/projects/${params.slug}/entities/characters/${updated.slug}`,
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!entity || !confirm("Delete this character?")) return;
    try {
      await api(`/projects/${params.slug}/entities/${entity.slug}`, {
        method: "DELETE",
      });
      router.push(`/projects/${params.slug}/entities/characters`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete");
    }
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
        <p className="text-muted-foreground">Character not found</p>
      </div>
    );

  const allRelationships = mergeRelationships(
    entity.sourceRelationships,
    entity.targetRelationships,
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      <EntityHeader
        kind="Character"
        icon={Users}
        imageUrl={entity.imageUrl}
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

      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        {/* The rail comes first on small screens: the facts before the prose. */}
        <aside className="lg:col-start-2 lg:row-start-1">
          <div className="lg:sticky lg:top-6">
            <SignalPanel label="Dossier">
              <EntityFieldsCard
                variant="rail"
                title="Character details"
                fields={CHARACTER_FIELDS}
                values={
                  editing
                    ? {
                        status: editStatus,
                        species: editSpecies,
                        age: editAge,
                        role: editRole,
                      }
                    : {
                        status: entity.character?.status,
                        species: entity.character?.species,
                        age: entity.character?.age,
                        role: entity.character?.role,
                      }
                }
                editing={editing}
                onChange={(key, value) => {
                  const setters: Record<string, (v: string) => void> = {
                    status: setEditStatus,
                    species: setEditSpecies,
                    age: setEditAge,
                    role: setEditRole,
                  };
                  setters[key]?.(value);
                }}
              />
              <CustomFieldsSection
                variant="rail"
                projectSlug={params.slug}
                entityType="CHARACTER"
                customFields={entity.character?.customFields ?? {}}
                editing={editing}
                editCustomFields={editCustomFields}
                onEditCustomFieldsChange={setEditCustomFields}
                onSchemaKeysChange={setCustomFieldKeys}
              />
            </SignalPanel>
          </div>
        </aside>

        <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1">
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
            placeholder="Character backstory..."
          />
          <RichTextSection
            title="Voice notes"
            value={entity.character?.voiceNotes ?? null}
            editing={editing}
            editValue={editVoiceNotes}
            onEditChange={setEditVoiceNotes}
            rows={4}
            placeholder="Speech patterns, verbal tics, vocabulary level..."
            privateNote="Private. Used by your AI, never shown on the public wiki."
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
        </div>
      </div>
    </div>
  );
}
