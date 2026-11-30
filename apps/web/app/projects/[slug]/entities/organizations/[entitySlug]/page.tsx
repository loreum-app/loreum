"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Textarea } from "@loreum/ui/textarea";
import { Label } from "@loreum/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@loreum/ui/card";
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
import {
  CustomFieldsSection,
  changedCustomFields,
  type CustomFieldValues,
} from "../../_components/custom-fields-section";
import { HistorySection } from "@/components/history-section";
import { LinkedFromSection } from "@/components/references/linked-from";
import { LoadFailure } from "@/components/load-failure";
import { DetailPageHeader } from "@/components/detail-page-header";
import { Combobox } from "@loreum/ui/combobox";

import { Users, X, Plus } from "lucide-react";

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
  const [editCustomFields, setEditCustomFields] = useState<CustomFieldValues>(
    {},
  );
  const [customFieldKeys, setCustomFieldKeys] = useState<string[]>([]);

  const [characters, setCharacters] = useState<CharacterListItem[]>([]);
  const [addMemberSlug, setAddMemberSlug] = useState("");
  const [addMemberRole, setAddMemberRole] = useState("");
  const [addingMember, setAddingMember] = useState(false);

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
    const customFields = changedCustomFields(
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
    if (!entity || !confirm("Delete this organization?")) return;
    try {
      await api(`/projects/${params.slug}/entities/${entity.slug}`, {
        method: "DELETE",
      });
      router.push(`/projects/${params.slug}/entities/organizations`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete");
    }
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

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <DetailPageHeader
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
      >
        <EntityTags tags={entity.entityTags} />
      </DetailPageHeader>

      <div className="space-y-6">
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

        {editing ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Organization Details</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label>Status</Label>
                  <Select
                    value={editStatus}
                    onValueChange={(v) => v && setEditStatus(v)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select status" />
                    </SelectTrigger>
                    <SelectContent>
                      {STATUS_OPTIONS.map((o) => (
                        <SelectItem key={o} value={o}>
                          {o}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Territory</Label>
                  <Input
                    value={editTerritory}
                    onChange={(e) => setEditTerritory(e.target.value)}
                    placeholder="Territory description"
                  />
                </div>
                <div className="col-span-1 sm:col-span-2 space-y-1">
                  <Label>Ideology</Label>
                  <Textarea
                    value={editIdeology}
                    onChange={(e) => setEditIdeology(e.target.value)}
                    rows={3}
                    placeholder="Core ideology or mission..."
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        ) : (
          entity.organization && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Organization Details
                </CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  {entity.organization.status && (
                    <div>
                      <dt className="text-muted-foreground">Status</dt>
                      <dd className="font-medium capitalize">
                        {entity.organization.status}
                      </dd>
                    </div>
                  )}
                  {entity.organization.territory && (
                    <div>
                      <dt className="text-muted-foreground">Territory</dt>
                      <dd className="font-medium">
                        {entity.organization.territory}
                      </dd>
                    </div>
                  )}
                  {entity.organization.parentOrg && (
                    <div>
                      <dt className="text-muted-foreground">
                        Parent Organization
                      </dt>
                      <dd className="font-medium">
                        <Link
                          href={`/projects/${params.slug}/entities/organizations/${entity.organization.parentOrg.entity.slug}`}
                          className="hover:underline"
                        >
                          {entity.organization.parentOrg.entity.name}
                        </Link>
                      </dd>
                    </div>
                  )}
                </dl>
                {entity.organization.ideology && (
                  <div className="mt-3 text-sm">
                    <dt className="text-muted-foreground mb-1">Ideology</dt>
                    <dd>
                      <span className="whitespace-pre-wrap">
                        {entity.organization.ideology}
                      </span>
                    </dd>
                  </div>
                )}
              </CardContent>
            </Card>
          )
        )}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4" />
              Members{members.length > 0 && ` (${members.length})`}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {members.length > 0 && (
              <div className="mb-4 space-y-1">
                {members.map((m) => (
                  <div
                    key={m.character.entity.id}
                    className="flex items-center justify-between rounded-md p-2 text-sm hover:bg-muted"
                  >
                    <Link
                      href={`/projects/${params.slug}/entities/characters/${m.character.entity.slug}`}
                      className="font-medium hover:underline"
                    >
                      {m.character.entity.name}
                    </Link>
                    <div className="flex items-center gap-2">
                      {m.role && (
                        <span className="text-xs text-muted-foreground">
                          {m.role}
                        </span>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        onClick={() =>
                          handleRemoveMember(m.character.entity.slug)
                        }
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-end gap-2">
              <div className="flex-1 space-y-1">
                <Label className="text-xs">Character</Label>
                <Combobox
                  options={characters
                    .filter(
                      (c) =>
                        !members.some(
                          (m) => m.character.entity.slug === c.slug,
                        ),
                    )
                    .map((c) => ({ value: c.slug, label: c.name }))}
                  value={addMemberSlug}
                  onValueChange={setAddMemberSlug}
                  placeholder="Select character..."
                  searchPlaceholder="Search characters..."
                />
              </div>
              <div className="w-36 space-y-1">
                <Label className="text-xs">Role</Label>
                <Input
                  value={addMemberRole}
                  onChange={(e) => setAddMemberRole(e.target.value)}
                  placeholder="e.g. Leader"
                />
              </div>
              <Button
                size="sm"
                onClick={handleAddMember}
                disabled={!addMemberSlug || addingMember}
              >
                <Plus className="mr-1 h-4 w-4" />
                Add
              </Button>
            </div>
          </CardContent>
        </Card>

        <CustomFieldsSection
          projectSlug={params.slug}
          entityType="ORGANIZATION"
          customFields={entity.organization?.customFields ?? {}}
          editing={editing}
          editCustomFields={editCustomFields}
          onEditCustomFieldsChange={setEditCustomFields}
          onSchemaKeysChange={setCustomFieldKeys}
        />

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
          placeholder="Organization history..."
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
  );
}
