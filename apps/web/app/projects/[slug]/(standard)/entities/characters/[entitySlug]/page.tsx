"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import {
  EditableWhen,
  useCanAuthor,
  useCanEditCharacter,
  useProject,
} from "@/lib/project-context";
import { api, ApiError } from "@/lib/api";
import { useLiveEntity } from "@/lib/live/use-live-entity";
import { LiveRecordPage } from "@/components/live/live-record";
import { clearRecordDrafts } from "@/lib/drafts";
import type { FieldValues } from "@/lib/field-values";
import { showsSpeciesText } from "@/lib/species";
import {
  FactsPanel,
  RelationshipsSection,
  TimelineSection,
  LoreSection,
  SpeciesCharactersSection,
  RichTextSection,
} from "../../_components/entity-sections";
import { CustomFieldsSection } from "../../_components/custom-fields-section";
import { LoadFailure } from "@/components/load-failure";
import type { RecordText } from "@/components/co-editing/edited-together";
import type { TextSectionField } from "@/lib/text-sections";
import { HistorySection } from "@/components/history-section";
import { LinkedFromSection } from "@/components/references/linked-from";
import { UnlinkedNamesSection } from "@/components/references/unlinked/unlinked-names-section";
import { useMembership } from "@/lib/membership-context";
import { WorkspaceComments } from "@/components/comments/workspace-comments";
import { CharacterKnows } from "@/components/knowledge/character-knows";
import { EntityHeader } from "@/components/workspace/entity-header";
import { EntityRecord } from "@/components/workspace/entity-record";
import { GallerySection } from "@/components/workspace/gallery-section";
import { TagsSection } from "@/components/workspace/tags-section";
import { NamesSection } from "@/components/workspace/names-section";
import { StatusSection } from "@/components/workspace/status-section";
import { GenderSection } from "@/components/workspace/gender-section";
import { sectionDraftKey } from "@/components/workspace/section-edit";
import { SPECIES_FIELD_KEY } from "@loreum/types";
import type {
  SecretSection,
  EntityName,
  EntityStatusChange,
  FormerSlug,
  GalleryImage,
  EntityHub as EntityHubRecord,
  CalculatedValues,
} from "@loreum/types";
import { Users } from "lucide-react";
import { useBuiltInTypeColor } from "@/lib/built-in-type-colors-context";
import type { FieldConfig } from "@/components/entity-facts";
import {
  CHARACTER_ROLE_OPTIONS,
  CHARACTER_SPECIES_OPTIONS,
  CHARACTER_STATUS_OPTIONS,
  optionLabel,
} from "@/lib/entity-options";

interface EntityHub {
  id: string;
  name: string;
  slug: string;
  type: string;
  summary: string | null;
  /** One of the kinds the world defines for the type. */
  kind: string | null;
  description: string | null;
  backstory: string | null;
  /** The secret sections of the texts; authors only. */
  sections?: SecretSection[];
  secrets: string | null;
  /** Hidden from players and the public wiki. */
  secret: boolean;
  notes: string | null;
  imageUrl: string | null;
  /** The record's own icon, by name. */
  icon: string | null;
  gallery: GalleryImage[];
  /** What it needs because of level lines in skill and tech trees. */
  requirement: EntityHubRecord["requirement"];
  names: EntityName[];
  /** Old slugs that still lead here; see NamesSection. */
  formerSlugs: FormerSlug[];
  /** The values of the record's calculated fields, computed on this read. */
  calculated: CalculatedValues;
  statuses: EntityStatusChange[];
  character: {
    status: string | null;
    species: string | null;
    age: string | null;
    gender: string | null;
    /** Null while the world doesn't use pronouns. */
    pronouns: string | null;
    role: string | null;
    voiceNotes: string | null;
    customFields?: Record<string, unknown>;
  } | null;
  sourceRelationships: EntityHubRecord["sourceRelationships"];
  targetRelationships: EntityHubRecord["targetRelationships"];
  timelineEventEntities: {
    timelineEvent: {
      id: string;
      name: string;
      date: string;
      significance: string;
    };
  }[];
  speciesCharacters?: EntityHubRecord["speciesCharacters"];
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

const CHARACTER_FIELDS: FieldConfig[] = [
  { key: "species", label: "Species", options: CHARACTER_SPECIES_OPTIONS },
  { key: "age", label: "Age", placeholder: "Age or age description" },
  {
    key: "role",
    label: "Narrative role",
    options: CHARACTER_ROLE_OPTIONS,
    placeholder: "Choose or type a role",
  },
];

const TYPE_ROUTE: Record<string, string> = {
  CHARACTER: "entities/characters",
  LOCATION: "entities/locations",
  ORGANIZATION: "entities/organizations",
  ITEM: "entities/items",
};

export default function CharacterDetailPage() {
  const params = useRouteParams<{ slug: string; entitySlug: string }>();
  const { project } = useProject();
  const iconColor = useBuiltInTypeColor("CHARACTER");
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
  const canAuthor = useCanAuthor();
  // A player may edit their own character in the parts the API accepts from
  // them: name, summary, other names, description, backstory, secrets,
  // custom fields and sheet, and gallery. The page is editable for them, and
  // authorsOnly marks the parts only authors edit.
  const canEdit = useCanEditCharacter(entity?.id ?? "");
  const membership = useMembership();
  const readsAsPlayer = membership?.role === "PLAYER";
  const authorsOnly = (part: React.ReactNode) => (
    <EditableWhen editable={canAuthor}>{part}</EditableWhen>
  );
  useEffect(() => {
    api<EntityHub>(`/projects/${params.slug}/entities/${params.entitySlug}`)
      .then((data) => {
        // Another type's page, or another address of this entity (a former
        // slug or an other name's slug form), moves to the current one.
        if (data.type !== "CHARACTER" || data.slug !== params.entitySlug) {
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

  const live = useLiveEntity(params.slug, entity, (updated) => {
    setEntity(updated);
    setHistoryKey((k) => k + 1);
  });

  /**
   * Saves one section's fields. Rejects on failure so the section shows the
   * error and keeps its form open.
   */
  const patch = async (body: Record<string, unknown>) => {
    if (!entity) return;
    const updated = await live.save(body, (sent) =>
      api<EntityHub>(`/projects/${params.slug}/entities/${entity.slug}`, {
        method: "PATCH",
        body: JSON.stringify(sent),
      }),
    );
    setEntity(updated);
    setHistoryKey((k) => k + 1);
    if (updated.slug !== params.entitySlug) {
      router.replace(
        `/projects/${params.slug}/entities/characters/${updated.slug}`,
      );
    }
  };
  const reload = async () => {
    const data = await api<EntityHub>(
      `/projects/${params.slug}/entities/${params.entitySlug}`,
    );
    setEntity(data);
    return data;
  };
  const saveCharacter = (fields: Record<string, unknown>) =>
    patch({ character: fields });

  const recordText = (field: TextSectionField): RecordText | undefined =>
    entity
      ? {
          model: "Entity",
          id: entity.id,
          field,
          recordName: entity.name,
          reload: async () => {
            await reload();
            setHistoryKey((k) => k + 1);
          },
        }
      : undefined;

  const handleDelete = async () => {
    if (!entity) return;
    // Errors propagate to the confirmation dialog, which shows them.
    await api(`/projects/${params.slug}/entities/${entity.slug}`, {
      method: "DELETE",
    });
    clearRecordDrafts([entity.id]);
    router.push(`/projects/${params.slug}/entities/characters`);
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
  if (notFound || !entity || live.hidden)
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-muted-foreground">Character not found</p>
      </div>
    );

  const draftKey = (section: string) =>
    sectionDraftKey(project.id, entity.id, section);

  return (
    <LiveRecordPage live={live} model="Entity" id={entity.id}>
      <EditableWhen editable={canEdit}>
        <CustomFieldsSection
          projectSlug={params.slug}
          entityType="CHARACTER"
          customFields={entity.character?.customFields ?? {}}
          calculated={entity.calculated}
          kind={entity.kind}
          onKindChange={(kind) => patch({ kind })}
          draftKey={draftKey("custom-fields")}
          onSave={(customFields: FieldValues) =>
            saveCharacter({ customFields })
          }
          sheetTitle="Character sheet"
        >
          {(customFieldParts) => (
            <EntityRecord
              gallery={
                <GallerySection
                  projectSlug={params.slug}
                  entitySlug={entity.slug}
                  entityName={entity.name}
                  icon={Users}
                  iconColor={iconColor}
                  ownIcon={entity.icon}
                  onIconChange={(icon) => patch({ icon })}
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
                  recordId={entity.id}
                  kind="Character"
                  name={entity.name}
                  summary={entity.summary}
                  secret={entity.secret}
                  requirement={entity.requirement}
                  yours={
                    readsAsPlayer &&
                    membership.characters.some((c) => c.id === entity.id)
                  }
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
                  tags={authorsOnly(
                    <TagsSection
                      projectSlug={params.slug}
                      tags={entity.entityTags.map((t) => t.tag)}
                      draftKey={draftKey("tags")}
                      onSave={(tags) => patch({ tags })}
                      className="mt-3"
                    />,
                  )}
                />
              }
              rail={authorsOnly(
                <>
                  <StatusSection
                    projectSlug={params.slug}
                    statuses={entity.statuses}
                    oldStatus={optionLabel(
                      CHARACTER_STATUS_OPTIONS,
                      entity.character?.status,
                    )}
                    draftKey={draftKey("statuses")}
                    onSave={(statuses) => patch({ statuses })}
                  />
                  <GenderSection
                    entity={entity}
                    usePronouns={project.usePronouns}
                    draftKey={draftKey("gender")}
                    onSave={patch}
                    reload={reload}
                  />
                  <FactsPanel
                    label="Dossier"
                    fields={CHARACTER_FIELDS.filter(
                      (field) =>
                        field.key !== SPECIES_FIELD_KEY ||
                        showsSpeciesText(
                          customFieldParts.schema,
                          entity.character,
                        ),
                    )}
                    values={{
                      species: entity.character?.species,
                      age: entity.character?.age,
                      role: entity.character?.role,
                    }}
                    draftKey={draftKey("facts")}
                    onSave={saveCharacter}
                  >
                    {/* The custom fields, which the player may edit. */}
                    <EditableWhen editable={canEdit}>
                      {customFieldParts.summary}
                    </EditableWhen>
                  </FactsPanel>
                </>,
              )}
            >
              <RichTextSection
                title="Description"
                value={entity.description}
                text={recordText("description")}
                draftKey={draftKey("description")}
                secretSections={{
                  field: "description",
                  sections: entity.sections,
                }}
                onSave={(description, sections) =>
                  patch({ description, ...sections })
                }
                placeholder="Detailed description..."
              />
              {customFieldParts.sheet}
              <RichTextSection
                title="Backstory"
                value={entity.backstory}
                text={recordText("backstory")}
                draftKey={draftKey("backstory")}
                secretSections={{
                  field: "backstory",
                  sections: entity.sections,
                }}
                onSave={(backstory, sections) =>
                  patch({ backstory, ...sections })
                }
                placeholder="Character backstory..."
              />
              {/* Voice notes are the authors' writing aid; the API leaves
                them out for players. */}
              {!readsAsPlayer &&
                authorsOnly(
                  <RichTextSection
                    title="Voice notes"
                    value={entity.character?.voiceNotes ?? null}
                    draftKey={draftKey("voice-notes")}
                    onSave={(voiceNotes) => saveCharacter({ voiceNotes })}
                    rows={4}
                    placeholder="Speech patterns, verbal tics, vocabulary level..."
                    privateNote="Private. Used by your AI, never shown on the public wiki."
                  />,
                )}

              {authorsOnly(
                <>
                  <RelationshipsSection
                    entityName={entity.name}
                    sourceRelationships={entity.sourceRelationships}
                    targetRelationships={entity.targetRelationships}
                    projectSlug={params.slug}
                    onChanged={() => setReloadKey((k) => k + 1)}
                    familyOf={entity.slug}
                  />
                  <SpeciesCharactersSection
                    characters={entity.speciesCharacters}
                    entitySlug={entity.slug}
                    projectSlug={params.slug}
                  />
                  <TimelineSection
                    events={entity.timelineEventEntities}
                    projectSlug={params.slug}
                  />
                  <LoreSection
                    articles={entity.loreArticleEntities}
                    projectSlug={params.slug}
                  />
                </>,
              )}

              <RichTextSection
                title="Secrets"
                value={entity.secrets}
                draftKey={draftKey("secrets")}
                onSave={(secrets) => patch({ secrets })}
                rows={4}
                placeholder="Hidden information..."
                privateNote="Private. Never shown on the public wiki."
              />
              {/* Notes are the authors' own; the API leaves them out for
                players. */}
              {!readsAsPlayer &&
                authorsOnly(
                  <RichTextSection
                    title="Notes"
                    value={entity.notes}
                    text={recordText("notes")}
                    draftKey={draftKey("notes")}
                    secretSections={{
                      field: "notes",
                      sections: entity.sections,
                    }}
                    onSave={(notes, sections) => patch({ notes, ...sections })}
                    rows={4}
                    placeholder="Notes for you and your co-authors. Readers and players never see them."
                    privateNote="Private. Never shown to players or on the public wiki."
                  />,
                )}

              <CharacterKnows
                projectSlug={params.slug}
                characterId={entity.id}
                characterName={entity.name}
              />

              <LinkedFromSection
                projectSlug={params.slug}
                targetModel="Entity"
                targetId={entity.id}
                reloadKey={historyKey}
              />
              <UnlinkedNamesSection
                projectSlug={params.slug}
                target={{ model: "Entity", id: entity.id, name: entity.name }}
                onChanged={() => setReloadKey((k) => k + 1)}
              />
              <WorkspaceComments
                projectSlug={params.slug}
                targetModel="Entity"
                targetId={entity.id}
              />

              {authorsOnly(
                <HistorySection
                  projectSlug={params.slug}
                  targetModel="Entity"
                  targetId={entity.id}
                  reloadKey={historyKey}
                  onUndone={() => setReloadKey((k) => k + 1)}
                />,
              )}
            </EntityRecord>
          )}
        </CustomFieldsSection>
      </EditableWhen>
    </LiveRecordPage>
  );
}
