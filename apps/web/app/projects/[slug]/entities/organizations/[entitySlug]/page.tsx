"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { changedFieldValues, type FieldValues } from "@/lib/field-values";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  EntityTags,
  RelationshipsSection,
  TimelineSection,
  LoreSection,
  RichTextSection,
  mergeRelationships,
} from "../../_components/entity-sections";
import { CustomFieldsSection } from "../../_components/custom-fields-section";
import { HistorySection } from "@/components/history-section";
import { LinkedFromSection } from "@/components/references/linked-from";
import { LoadFailure } from "@/components/load-failure";
import { EntityHeader } from "@/components/workspace/entity-header";
import { EntityRecord } from "@/components/workspace/entity-record";
import { EntityGallery } from "@/components/workspace/entity-gallery";
import type { GalleryImage } from "@loreum/types";
import { WorkspaceSection } from "@/components/workspace/section";
import { EntityFacts, type FieldConfig } from "@/components/entity-facts";
import { Combobox } from "@loreum/ui/combobox";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { Building2, Users, X, Plus } from "lucide-react";

interface OrgMember {
  character: { entity: { id: string; name: string; slug: string } };
  role: string | null;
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
  organization: {
    ideology: string | null;
    territory: string | null;
    status: string | null;
    parentOrgId: string | null;
    parentOrg: { entity: { name: string; slug: string } } | null;
    members: OrgMember[];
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
  entityTags: { tag: { id: string; name: string; color: string | null } }[];
}

interface CharacterListItem {
  id: string;
  name: string;
  slug: string;
  type: string;
}

const STATUS_OPTIONS = ["active", "dissolved", "underground", "emerging"];
const ORGANIZATION_FIELDS: FieldConfig[] = [
  {
    key: "status",
    label: "Status",
    type: "select",
    capitalize: true,
    options: STATUS_OPTIONS.map((o) => ({ value: o, label: o })),
    placeholder: "Select status",
  },
  {
    key: "territory",
    label: "Territory",
    type: "text",
    placeholder: "Territory description",
  },
];
const TYPE_ROUTE: Record<string, string> = {
  CHARACTER: "entities/characters",
  LOCATION: "entities/locations",
  ORGANIZATION: "entities/organizations",
  ITEM: "entities/items",
};

export default function OrganizationDetailPage() {
  const params = useParams<{ slug: string; entitySlug: string }>();
  const router = useRouter();
  const [entity, setEntity] = useState<EntityHub | null>(null);
  useBreadcrumbLabel(entity?.name);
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
  const [editTerritory, setEditTerritory] = useState("");
  const [editIdeology, setEditIdeology] = useState("");
  const [editCustomFields, setEditCustomFields] = useState<FieldValues>({});
  const [customFieldKeys, setCustomFieldKeys] = useState<string[]>([]);

  const [characters, setCharacters] = useState<CharacterListItem[]>([]);
  const [addMemberSlug, setAddMemberSlug] = useState("");
  const [addMemberRole, setAddMemberRole] = useState("");
  const [addingMember, setAddingMember] = useState(false);
  const { openCreate, dialog: pickerCreateDialog } = usePickerCreate(
    params.slug,
  );

  useEffect(() => {
    api<CharacterListItem[]>(`/projects/${params.slug}/entities?type=CHARACTER`)
      .then(setCharacters)
      .catch(() => {});
  }, [params.slug]);

  useEffect(() => {
    api<EntityHub>(`/projects/${params.slug}/entities/${params.entitySlug}`)
      .then((data) => {
        if (data.type !== "ORGANIZATION") {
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
    setEditStatus(entity.organization?.status ?? "");
    setEditTerritory(entity.organization?.territory ?? "");
    setEditIdeology(entity.organization?.ideology ?? "");
    setEditCustomFields(entity.organization?.customFields ?? {});
    setEditing(true);
  };

  const handleSave = async () => {
    if (!entity) return;
    setSaving(true);
    setError(null);
    const customFields = changedFieldValues(
      customFieldKeys,
      entity.organization?.customFields ?? {},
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
            organization: {
              status: editStatus || null,
              territory: editTerritory.trim() || null,
              ideology: editIdeology.trim() || null,
              ...(Object.keys(customFields).length > 0 && { customFields }),
            },
          }),
        },
      );
      setEntity(updated);
      setEditing(false);
      setHistoryKey((k) => k + 1);
      if (updated.slug !== params.entitySlug)
        router.replace(
          `/projects/${params.slug}/entities/organizations/${updated.slug}`,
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
    router.push(`/projects/${params.slug}/entities/organizations`);
  };

  const handleAddMember = async () => {
    if (!entity || !addMemberSlug) return;
    setAddingMember(true);
    setError(null);
    try {
      const updated = await api<EntityHub>(
        `/projects/${params.slug}/entities/${entity.slug}/members`,
        {
          method: "POST",
          body: JSON.stringify({
            characterSlug: addMemberSlug,
            role: addMemberRole.trim() || undefined,
          }),
        },
      );
      setEntity(updated);
      setAddMemberSlug("");
      setAddMemberRole("");
      setHistoryKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to add member");
    } finally {
      setAddingMember(false);
    }
  };

  const handleRemoveMember = async (characterSlug: string) => {
    if (!entity) return;
    setError(null);
    try {
      await api(
        `/projects/${params.slug}/entities/${entity.slug}/members/${characterSlug}`,
        { method: "DELETE" },
      );
      setReloadKey((k) => k + 1);
      setHistoryKey((k) => k + 1);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to remove member",
      );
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
        <p className="text-muted-foreground">Organization not found</p>
      </div>
    );

  const allRelationships = mergeRelationships(
    entity.sourceRelationships,
    entity.targetRelationships,
  );
  const members = entity.organization?.members ?? [];

  const parentOrg = entity.organization?.parentOrg;

  return (
    <EntityRecord
      railLabel="Charter"
      gallery={
        <EntityGallery
          projectSlug={params.slug}
          entitySlug={entity.slug}
          entityName={entity.name}
          icon={Building2}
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
          kind="Organization"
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
          <EntityFacts
            fields={ORGANIZATION_FIELDS}
            values={
              editing
                ? { status: editStatus, territory: editTerritory }
                : {
                    status: entity.organization?.status,
                    territory: entity.organization?.territory,
                  }
            }
            editing={editing}
            onChange={(key, value) => {
              if (key === "status") setEditStatus(value);
              if (key === "territory") setEditTerritory(value);
            }}
            extraRows={
              parentOrg
                ? [
                    {
                      label: "Parent",
                      value: (
                        <Link
                          href={`/projects/${params.slug}/entities/organizations/${parentOrg.entity.slug}`}
                          className="hover:underline"
                        >
                          {parentOrg.entity.name}
                        </Link>
                      ),
                    },
                  ]
                : []
            }
          />
          <CustomFieldsSection
            projectSlug={params.slug}
            entityType="ORGANIZATION"
            customFields={entity.organization?.customFields ?? {}}
            editing={editing}
            editCustomFields={editCustomFields}
            onEditCustomFieldsChange={setEditCustomFields}
            onSchemaKeysChange={setCustomFieldKeys}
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
        title="Ideology"
        value={entity.organization?.ideology ?? null}
        editing={editing}
        editValue={editIdeology}
        onEditChange={setEditIdeology}
        rows={3}
        placeholder="Core ideology or mission..."
      />
      <RichTextSection
        title="Backstory"
        value={entity.backstory}
        editing={editing}
        editValue={editBackstory}
        onEditChange={setEditBackstory}
        placeholder="Organization history..."
      />

      <WorkspaceSection title="Members" icon={Users} count={members.length}>
        {members.length > 0 && (
          <ul className="mb-4 divide-y rounded-xl border">
            {members.map((m) => (
              <li
                key={m.character.entity.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
              >
                <Link
                  href={`/projects/${params.slug}/entities/characters/${m.character.entity.slug}`}
                  className="font-medium hover:underline"
                >
                  {m.character.entity.name}
                </Link>
                <div className="flex items-center gap-2">
                  {m.role && (
                    <span className="font-mono text-xs text-muted-foreground">
                      {m.role}
                    </span>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label={`Remove ${m.character.entity.name}`}
                    onClick={() => handleRemoveMember(m.character.entity.slug)}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1">
            <Label className="text-xs">Character</Label>
            <Combobox
              options={characters
                .filter(
                  (c) =>
                    !members.some((m) => m.character.entity.slug === c.slug),
                )
                .map((c) => ({ value: c.slug, label: c.name }))}
              value={addMemberSlug}
              onValueChange={setAddMemberSlug}
              placeholder="Select character..."
              searchPlaceholder="Search characters..."
              createLabel="New character"
              onCreate={(name) =>
                openCreate({
                  kind: "entity",
                  entityType: "CHARACTER",
                  name,
                  onCreated: (character) => {
                    setCharacters((prev) => [...prev, character]);
                    setAddMemberSlug(character.slug);
                  },
                })
              }
            />
          </div>
          <div className="space-y-1 sm:w-40">
            <Label className="text-xs">Role</Label>
            <Input
              value={addMemberRole}
              onChange={(e) => setAddMemberRole(e.target.value)}
              placeholder="e.g. Leader"
            />
          </div>
          <Button
            variant="outline"
            onClick={handleAddMember}
            disabled={!addMemberSlug || addingMember}
          >
            <Plus />
            Add member
          </Button>
        </div>
      </WorkspaceSection>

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
      {pickerCreateDialog}
    </EntityRecord>
  );
}
