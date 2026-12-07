"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { useProject } from "@/lib/project-context";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { clearRecordDrafts } from "@/lib/drafts";
import type { FieldValues } from "@/lib/field-values";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  FactsPanel,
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
import { GallerySection } from "@/components/workspace/gallery-section";
import { TagsSection } from "@/components/workspace/tags-section";
import { NamesSection } from "@/components/workspace/names-section";
import { StatusSection } from "@/components/workspace/status-section";
import { sectionDraftKey } from "@/components/workspace/section-edit";
import type {
  EntityName,
  EntityStatusChange,
  FormerSlug,
  GalleryImage,
} from "@loreum/types";
import { WorkspaceSection } from "@/components/workspace/section";
import type { FieldConfig } from "@/components/entity-facts";
import { Combobox } from "@loreum/ui/combobox";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { Building2, Users, X, Plus } from "lucide-react";
import { useBuiltInTypeColor } from "@/lib/built-in-type-colors-context";
import { ORGANIZATION_STATUS_OPTIONS, optionLabel } from "@/lib/entity-options";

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
  names: EntityName[];
  /** Old slugs that still lead here; see NamesSection. */
  formerSlugs: FormerSlug[];
  statuses: EntityStatusChange[];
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

const ORGANIZATION_FIELDS: FieldConfig[] = [
  {
    key: "territory",
    label: "Territory",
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
  const params = useRouteParams<{ slug: string; entitySlug: string }>();
  const { project } = useProject();
  const iconColor = useBuiltInTypeColor("ORGANIZATION");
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

  const [characters, setCharacters] = useState<CharacterListItem[]>([]);
  const [addMemberSlug, setAddMemberSlug] = useState("");
  const [addMemberRole, setAddMemberRole] = useState("");
  const [addingMember, setAddingMember] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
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
        // Another type's page, or another address of this entity (a former
        // slug or an other name's slug form), moves to the current one.
        if (data.type !== "ORGANIZATION" || data.slug !== params.entitySlug) {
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

  /**
   * Saves one section's fields. Rejects on failure so the section shows the
   * error and keeps its form open.
   */
  const patch = async (body: Record<string, unknown>) => {
    if (!entity) return;
    const updated = await api<EntityHub>(
      `/projects/${params.slug}/entities/${entity.slug}`,
      { method: "PATCH", body: JSON.stringify(body) },
    );
    setEntity(updated);
    setHistoryKey((k) => k + 1);
    if (updated.slug !== params.entitySlug) {
      router.replace(
        `/projects/${params.slug}/entities/organizations/${updated.slug}`,
      );
    }
  };
  const saveOrganization = (fields: Record<string, unknown>) =>
    patch({ organization: fields });

  const handleDelete = async () => {
    if (!entity) return;
    // Errors propagate to the confirmation dialog, which shows them.
    await api(`/projects/${params.slug}/entities/${entity.slug}`, {
      method: "DELETE",
    });
    clearRecordDrafts([entity.id]);
    router.push(`/projects/${params.slug}/entities/organizations`);
  };

  const handleAddMember = async () => {
    if (!entity || !addMemberSlug) return;
    setAddingMember(true);
    setMemberError(null);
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
      setMemberError(
        err instanceof ApiError ? err.message : "Failed to add member",
      );
    } finally {
      setAddingMember(false);
    }
  };

  const handleRemoveMember = async (characterSlug: string) => {
    if (!entity) return;
    setMemberError(null);
    try {
      await api(
        `/projects/${params.slug}/entities/${entity.slug}/members/${characterSlug}`,
        { method: "DELETE" },
      );
      setReloadKey((k) => k + 1);
      setHistoryKey((k) => k + 1);
    } catch (err) {
      setMemberError(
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
  const parentRows = parentOrg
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
    : [];

  const draftKey = (section: string) =>
    sectionDraftKey(project.id, entity.id, section);

  return (
    <EntityRecord
      gallery={
        <GallerySection
          projectSlug={params.slug}
          entitySlug={entity.slug}
          entityName={entity.name}
          icon={Building2}
          iconColor={iconColor}
          gallery={entity.gallery}
          onChange={(gallery) => {
            setEntity((current) => current && { ...current, gallery });
            setHistoryKey((k) => k + 1);
          }}
        />
      }
      header={
        <EntityHeader
          projectSlug={params.slug}
          kind="Organization"
          name={entity.name}
          summary={entity.summary}
          draftKey={draftKey("header")}
          onSave={patch}
          onDelete={handleDelete}
          names={
            <NamesSection
              projectSlug={params.slug}
              names={entity.names}
              formerSlugs={entity.formerSlugs}
              draftKey={draftKey("names")}
              onSave={(names) => patch({ names })}
            />
          }
          tags={
            <TagsSection
              projectSlug={params.slug}
              tags={entity.entityTags.map((t) => t.tag)}
              draftKey={draftKey("tags")}
              onSave={(tags) => patch({ tags })}
              className="mt-3"
            />
          }
        />
      }
      rail={
        <>
          <StatusSection
            projectSlug={params.slug}
            statuses={entity.statuses}
            oldStatus={optionLabel(
              ORGANIZATION_STATUS_OPTIONS,
              entity.organization?.status,
            )}
            draftKey={draftKey("statuses")}
            onSave={(statuses) => patch({ statuses })}
          />
          <FactsPanel
            label="Charter"
            fields={ORGANIZATION_FIELDS}
            values={{
              territory: entity.organization?.territory,
            }}
            draftKey={draftKey("facts")}
            onSave={saveOrganization}
            extraRows={parentRows}
          >
            <CustomFieldsSection
              projectSlug={params.slug}
              entityType="ORGANIZATION"
              entityTypeLabel="Organizations"
              customFields={entity.organization?.customFields ?? {}}
              draftKey={draftKey("custom-fields")}
              onSave={(customFields: FieldValues) =>
                saveOrganization({ customFields })
              }
            />
          </FactsPanel>
        </>
      }
    >
      <RichTextSection
        title="Description"
        value={entity.description}
        draftKey={draftKey("description")}
        onSave={(description) => patch({ description })}
        placeholder="Detailed description..."
      />
      <RichTextSection
        title="Ideology"
        value={entity.organization?.ideology ?? null}
        draftKey={draftKey("ideology")}
        onSave={(ideology) => saveOrganization({ ideology })}
        rows={3}
        placeholder="Core ideology or mission..."
      />
      <RichTextSection
        title="Backstory"
        value={entity.backstory}
        draftKey={draftKey("backstory")}
        onSave={(backstory) => patch({ backstory })}
        placeholder="Organization history..."
      />

      <WorkspaceSection title="Members" icon={Users} count={members.length}>
        {memberError && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {memberError}
          </p>
        )}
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
        draftKey={draftKey("secrets")}
        onSave={(secrets) => patch({ secrets })}
        rows={4}
        placeholder="Hidden information..."
        privateNote="Private. Never shown on the public wiki."
      />
      <RichTextSection
        title="Notes"
        value={entity.notes}
        draftKey={draftKey("notes")}
        onSave={(notes) => patch({ notes })}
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
