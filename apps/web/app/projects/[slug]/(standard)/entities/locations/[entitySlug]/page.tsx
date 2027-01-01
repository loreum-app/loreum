"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { useProject } from "@/lib/project-context";
import { api, ApiError } from "@/lib/api";
import { useLiveEntity } from "@/lib/live/use-live-entity";
import { LiveRecordPage } from "@/components/live/live-record";
import { clearRecordDrafts } from "@/lib/drafts";
import type { FieldValues } from "@/lib/field-values";
import {
  FactsPanel,
  RelationshipsSection,
  TimelineSection,
  LoreSection,
  SpeciesCharactersSection,
  RichTextSection,
} from "../../_components/entity-sections";
import { CustomFieldsSection } from "../../_components/custom-fields-section";
import type { RecordText } from "@/components/co-editing/edited-together";
import type { TextSectionField } from "@/lib/text-sections";
import { HistorySection } from "@/components/history-section";
import { LinkedFromSection } from "@/components/references/linked-from";
import { UnlinkedNamesSection } from "@/components/references/unlinked/unlinked-names-section";
import { WorkspaceComments } from "@/components/comments/workspace-comments";
import { LoadFailure } from "@/components/load-failure";
import { EntityHeader } from "@/components/workspace/entity-header";
import { EntityRecord } from "@/components/workspace/entity-record";
import { GallerySection } from "@/components/workspace/gallery-section";
import { TagsSection } from "@/components/workspace/tags-section";
import { NamesSection } from "@/components/workspace/names-section";
import { StatusSection } from "@/components/workspace/status-section";
import { sectionDraftKey } from "@/components/workspace/section-edit";
import type {
  SecretSection,
  EntityName,
  EntityStatusChange,
  FormerSlug,
  GalleryImage,
  EntityHub as EntityHubRecord,
  CalculatedValues,
} from "@loreum/types";
import { MapPin } from "lucide-react";
import { useWorldReadOnly } from "@/lib/project-context";
import { useMembership } from "@/lib/membership-context";
import { Button } from "@loreum/ui/button";
import { useBuiltInTypeColor } from "@/lib/built-in-type-colors-context";
import type { FieldConfig } from "@/components/entity-facts";
import { LOCATION_CONDITION_OPTIONS } from "@/lib/entity-options";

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
  location: {
    region: string | null;
    condition: string | null;
    mapId: string | null;
    waypoint: boolean;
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
  entityTags: { tag: { id: string; name: string; color: string | null } }[];
}

const LOCATION_FIELDS: FieldConfig[] = [
  { key: "region", label: "Region", placeholder: "e.g. Pacific Northwest" },
  { key: "condition", label: "Condition", options: LOCATION_CONDITION_OPTIONS },
];

const TYPE_ROUTE: Record<string, string> = {
  CHARACTER: "entities/characters",
  LOCATION: "entities/locations",
  ORGANIZATION: "entities/organizations",
  ITEM: "entities/items",
};

export default function LocationDetailPage() {
  const params = useRouteParams<{ slug: string; entitySlug: string }>();
  const { project } = useProject();
  const iconColor = useBuiltInTypeColor("LOCATION");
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
  const [waypointError, setWaypointError] = useState<string | null>(null);
  const readOnly = useWorldReadOnly();
  const readsAsPlayer = useMembership()?.role === "PLAYER";

  useEffect(() => {
    api<EntityHub>(`/projects/${params.slug}/entities/${params.entitySlug}`)
      .then((data) => {
        // Another type's page, or another address of this entity (a former
        // slug or an other name's slug form), moves to the current one.
        if (data.type !== "LOCATION" || data.slug !== params.entitySlug) {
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
        `/projects/${params.slug}/entities/locations/${updated.slug}`,
      );
    }
  };
  const saveLocation = (fields: Record<string, unknown>) =>
    patch({ location: fields });

  const recordText = (field: TextSectionField): RecordText | undefined =>
    entity
      ? {
          model: "Entity",
          id: entity.id,
          field,
          recordName: entity.name,
          reload: async () => {
            setEntity(
              await api<EntityHub>(
                `/projects/${params.slug}/entities/${params.entitySlug}`,
              ),
            );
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
    router.push(`/projects/${params.slug}/entities/locations`);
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
        <p className="text-muted-foreground">Location not found</p>
      </div>
    );

  const draftKey = (section: string) =>
    sectionDraftKey(project.id, entity.id, section);

  return (
    <LiveRecordPage live={live} model="Entity" id={entity.id}>
      <CustomFieldsSection
        projectSlug={params.slug}
        entityType="LOCATION"
        customFields={entity.location?.customFields ?? {}}
        calculated={entity.calculated}
        kind={entity.kind}
        onKindChange={(kind) => patch({ kind })}
        draftKey={draftKey("custom-fields")}
        onSave={(customFields: FieldValues) => saveLocation({ customFields })}
        sheetTitle="Sheet"
      >
        {(customFieldParts) => (
          <EntityRecord
            gallery={
              <GallerySection
                projectSlug={params.slug}
                entitySlug={entity.slug}
                entityName={entity.name}
                icon={MapPin}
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
                kind="Location"
                name={entity.name}
                summary={entity.summary}
                secret={entity.secret}
                requirement={entity.requirement}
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
                {entity.location?.waypoint && (
                  <section
                    aria-label="Waypoint"
                    className="space-y-2 rounded-lg border p-3 text-sm"
                  >
                    <p>
                      This place is a waypoint: maps draw it as a small dot, and
                      the list of locations leaves it out unless you show
                      waypoints.
                    </p>
                    {!readOnly && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setWaypointError(null);
                          saveLocation({ waypoint: false }).catch(
                            (error: unknown) =>
                              setWaypointError(
                                error instanceof Error
                                  ? error.message
                                  : String(error),
                              ),
                          );
                        }}
                      >
                        Make it a full place
                      </Button>
                    )}
                    {waypointError && (
                      <p role="alert" className="text-destructive">
                        Couldn&apos;t make it a full place. {waypointError}
                      </p>
                    )}
                  </section>
                )}
                <StatusSection
                  projectSlug={params.slug}
                  statuses={entity.statuses}
                  draftKey={draftKey("statuses")}
                  onSave={(statuses) => patch({ statuses })}
                />
                <FactsPanel
                  label="Survey"
                  fields={LOCATION_FIELDS}
                  values={{
                    region: entity.location?.region,
                    condition: entity.location?.condition,
                  }}
                  draftKey={draftKey("facts")}
                  onSave={saveLocation}
                >
                  {customFieldParts.summary}
                </FactsPanel>
              </>
            }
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
              placeholder="Location history..."
            />
            <RelationshipsSection
              entityName={entity.name}
              sourceRelationships={entity.sourceRelationships}
              targetRelationships={entity.targetRelationships}
              projectSlug={params.slug}
              onChanged={() => setReloadKey((k) => k + 1)}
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
            {!readsAsPlayer && (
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
              />
            )}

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

            <HistorySection
              projectSlug={params.slug}
              targetModel="Entity"
              targetId={entity.id}
              reloadKey={historyKey}
              onUndone={() => setReloadKey((k) => k + 1)}
            />
          </EntityRecord>
        )}
      </CustomFieldsSection>
    </LiveRecordPage>
  );
}
