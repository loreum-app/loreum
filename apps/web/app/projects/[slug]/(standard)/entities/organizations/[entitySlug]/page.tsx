"use client";

import { useBreadcrumbLabel } from "@/lib/breadcrumb-labels";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRouteParams } from "@/lib/use-route-params";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { useMembership } from "@/lib/membership-context";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { useLiveEntity } from "@/lib/live/use-live-entity";
import { LiveRecordPage } from "@/components/live/live-record";
import { clearRecordDrafts } from "@/lib/drafts";
import type { FieldValues } from "@/lib/field-values";
import { Button } from "@loreum/ui/button";
import {
  FactsPanel,
  RelationshipsSection,
  TimelineSection,
  LoreSection,
  SpeciesCharactersSection,
  RichTextSection,
  useRelationshipEditor,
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
import { WorkspaceSection } from "@/components/workspace/section";
import type { FieldConfig } from "@/components/entity-facts";
import { CreateRelationshipDialog } from "@/components/dialogs/create-relationship-dialog";
import { RelationshipFlags } from "@/components/relationships/relationship-list";
import {
  compareByStart,
  overlappingMembershipIds,
  relationshipFlags,
  sideRows,
  type SideRow,
} from "@/components/relationships/relationship-text";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { namePeriod } from "@/lib/entity-names";
import { Building2, Pencil, Users, X, Plus } from "lucide-react";
import { useBuiltInTypeColor } from "@/lib/built-in-type-colors-context";
import { ORGANIZATION_STATUS_OPTIONS, optionLabel } from "@/lib/entity-options";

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
  organization: {
    ideology: string | null;
    territory: string | null;
    status: string | null;
    parentOrgId: string | null;
    parentOrg: { entity: { name: string; slug: string } } | null;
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

  const [addMemberOpen, setAddMemberOpen] = useState(false);
  // The membership the author last chose to remove. It stays set while the
  // confirmation closes, so the dialog's text doesn't change as it fades.
  const [removingMember, setRemovingMember] = useState<SideRow | null>(null);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const readOnly = useWorldReadOnly();
  const readsAsPlayer = useMembership()?.role === "PLAYER";
  const refetch = () => {
    setReloadKey((k) => k + 1);
    setHistoryKey((k) => k + 1);
  };
  const memberEditor = useRelationshipEditor(params.slug, refetch);
  const membersChanged = () => {
    memberEditor.clearLoadError();
    refetch();
  };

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
        `/projects/${params.slug}/entities/organizations/${updated.slug}`,
      );
    }
  };
  const saveOrganization = (fields: Record<string, unknown>) =>
    patch({ organization: fields });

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
    router.push(`/projects/${params.slug}/entities/organizations`);
  };

  /**
   * Deletes one membership by id, since a character can hold several in one
   * organization. Rejects on failure so the confirmation shows the error.
   */
  const removeMember = async (relationshipId: string) => {
    await api(`/projects/${params.slug}/relationships/${relationshipId}`, {
      method: "DELETE",
    });
    membersChanged();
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
        <p className="text-muted-foreground">Organization not found</p>
      </div>
    );
  // Members are the memberships held in this organization. They get their
  // own section, so the Relationships section lists everything else.
  const isMembership = (rel: { kind: string }) => rel.kind === "membership";
  const memberships = entity.targetRelationships.filter(isMembership);
  const members = sideRows({
    name: entity.name,
    sourceRelationships: [],
    targetRelationships: memberships,
  }).sort(compareByStart);
  const membershipById = new Map(memberships.map((rel) => [rel.id, rel]));
  const overlaps = overlappingMembershipIds(memberships);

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
    <LiveRecordPage live={live} model="Entity" id={entity.id}>
      <CustomFieldsSection
        projectSlug={params.slug}
        entityType="ORGANIZATION"
        customFields={entity.organization?.customFields ?? {}}
        calculated={entity.calculated}
        kind={entity.kind}
        onKindChange={(kind) => patch({ kind })}
        draftKey={draftKey("custom-fields")}
        onSave={(customFields: FieldValues) =>
          saveOrganization({ customFields })
        }
        sheetTitle="Sheet"
      >
        {(customFieldParts) => (
          <EntityRecord
            gallery={
              <GallerySection
                projectSlug={params.slug}
                entitySlug={entity.slug}
                entityName={entity.name}
                icon={Building2}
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
                kind="Organization"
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
              text={recordText("backstory")}
              draftKey={draftKey("backstory")}
              secretSections={{
                field: "backstory",
                sections: entity.sections,
              }}
              onSave={(backstory, sections) =>
                patch({ backstory, ...sections })
              }
              placeholder="Organization history..."
            />

            <WorkspaceSection
              title="Members"
              icon={Users}
              count={members.length}
              action={
                !readOnly && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setAddMemberOpen(true)}
                  >
                    <Plus />
                    Add member
                  </Button>
                )
              }
            >
              {memberEditor.loadError && (
                <p role="alert" className="mb-3 text-sm text-destructive">
                  {memberEditor.loadError}
                </p>
              )}
              {members.length > 0 ? (
                <ul aria-label="Members" className="divide-y rounded-xl border">
                  {members.map((row) => {
                    const record = membershipById.get(row.id)!;
                    const period = namePeriod(row);
                    // Rows of one member differ by period, so it names the buttons.
                    const which = `${row.other.name}'s membership${period ? ` ${period}` : ""}`;
                    return (
                      <li
                        key={row.id}
                        className="flex gap-2 px-4 py-2.5 text-sm"
                      >
                        <div className="min-w-0 flex-1">
                          <p>
                            <Link
                              href={`/projects/${params.slug}/${TYPE_ROUTE[row.other.type] ?? "entities"}/${row.other.slug}`}
                              className="font-medium hover:underline"
                            >
                              {row.other.name}
                            </Link>{" "}
                            {/* The member's own label is their role here. */}
                            <span className="font-mono text-xs text-muted-foreground">
                              {record.label}
                            </span>
                            {period && (
                              <>
                                {" "}
                                <span className="text-muted-foreground">
                                  {period}
                                </span>
                              </>
                            )}
                            {row.end !== null && (
                              <>
                                {" "}
                                <span className="ml-1 rounded-full border px-2 py-px align-middle text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                                  Former
                                </span>
                              </>
                            )}
                          </p>
                          {row.description && (
                            <>
                              {" "}
                              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                                {row.description}
                              </p>
                            </>
                          )}
                          <RelationshipFlags
                            flags={relationshipFlags(record, overlaps)}
                          />
                        </div>
                        {!readOnly && (
                          <>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-7 shrink-0"
                              aria-label={`Edit ${which}`}
                              onClick={() => memberEditor.edit(row.id)}
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-7 shrink-0"
                              aria-label={`Remove ${which}`}
                              onClick={() => {
                                setRemovingMember(row);
                                setConfirmingRemove(true);
                              }}
                            >
                              <X className="size-3.5" />
                            </Button>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No members yet.</p>
              )}
              {memberEditor.dialog}
              <ConfirmDeleteDialog
                open={confirmingRemove}
                onOpenChange={setConfirmingRemove}
                title={`Remove ${removingMember?.other.name ?? ""}'s membership?`}
                description={`Both ${removingMember?.other.name ?? ""} and ${entity.name} stay; only this membership is removed. You can undo the delete from History.`}
                confirmLabel="Remove membership"
                onConfirm={async () => {
                  if (removingMember) await removeMember(removingMember.id);
                }}
              />
              <CreateRelationshipDialog
                open={addMemberOpen}
                onOpenChange={setAddMemberOpen}
                projectSlug={params.slug}
                initialTargetSlug={entity.slug}
                initialKind="membership"
                onCreated={() => {
                  setAddMemberOpen(false);
                  membersChanged();
                }}
              />
            </WorkspaceSection>

            <RelationshipsSection
              entityName={entity.name}
              sourceRelationships={entity.sourceRelationships}
              targetRelationships={entity.targetRelationships.filter(
                (rel) => !isMembership(rel),
              )}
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
