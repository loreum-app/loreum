"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import type {
  Entity,
  CreateEntityRequest,
  FieldDefinition,
} from "@loreum/types";
import { FieldInput } from "@/components/fields/field-input";
import { useEntityOptions } from "@/components/fields/use-entity-options";
import { useCustomTypes } from "@/lib/custom-types-context";
import {
  isEmptyFieldValue,
  missingRequiredFields,
  orderFieldsBySection,
  type FieldValues,
} from "@/lib/field-values";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ReferenceTextarea } from "@/components/references/reference-textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  CHARACTER_ROLE_OPTIONS,
  CHARACTER_SPECIES_OPTIONS,
  CHARACTER_STATUS_OPTIONS,
  LOCATION_CONDITION_OPTIONS,
  ORGANIZATION_STATUS_OPTIONS,
} from "@/lib/entity-options";

type EntityType = "CHARACTER" | "LOCATION" | "ORGANIZATION" | "ITEM";

const ENTITY_TYPES: { value: EntityType; label: string }[] = [
  { value: "CHARACTER", label: "Character" },
  { value: "LOCATION", label: "Location" },
  { value: "ORGANIZATION", label: "Organization" },
  { value: "ITEM", label: "Item" },
];

interface CreateEntityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  defaultType?: EntityType;
  /** Custom item type the new entity belongs to, when created from its page. */
  itemTypeId?: string;
  /**
   * Starting name, e.g. text typed into a picker. Read on mount only, so give
   * the dialog a new `key` when it changes.
   */
  initialName?: string;
  onCreated: (entity: Entity) => void;
}

const NO_FIELDS: FieldDefinition[] = [];

export function CreateEntityDialog({
  open,
  onOpenChange,
  projectSlug,
  defaultType,
  itemTypeId,
  initialName,
  onCreated,
}: CreateEntityDialogProps) {
  const [name, setName] = useState(initialName ?? "");
  const [summary, setSummary] = useState("");
  const [type, setType] = useState<EntityType>(defaultType ?? "CHARACTER");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [description, setDescription] = useState("");
  const [secrets, setSecrets] = useState("");
  const [notes, setNotes] = useState("");

  // Custom type fields, when creating an item of a type that has them;
  // required ones are asked for up front.
  const { types: customTypes } = useCustomTypes();
  const customType = customTypes?.find((t) => t.id === itemTypeId);
  const itemFieldSchema = customType?.fieldSchema ?? NO_FIELDS;
  // "New starship" for a Starships type, matching its list page's button.
  const noun =
    type === "ITEM" && customType
      ? customType.name.toLowerCase().replace(/s$/, "")
      : defaultType
        ? (ENTITY_TYPES.find(
            (t) => t.value === defaultType,
          )?.label?.toLowerCase() ?? "entity")
        : "entity";
  const typeFields =
    type === "ITEM" && itemTypeId ? orderFieldsBySection(itemFieldSchema) : [];
  const [itemValues, setItemValues] = useState<FieldValues>({});
  const { entities: entityOptions } = useEntityOptions(
    projectSlug,
    open ? typeFields : NO_FIELDS,
  );
  const requiredFields = typeFields.filter((f) => f.required);
  const optionalFields = typeFields.filter((f) => !f.required);
  const fieldInput = (field: FieldDefinition) => (
    <FieldInput
      key={field.key}
      field={field}
      value={itemValues[field.key]}
      entities={entityOptions}
      idPrefix="ent-field"
      onChange={(v) => setItemValues((prev) => ({ ...prev, [field.key]: v }))}
    />
  );

  // Character fields
  const [charStatus, setCharStatus] = useState("");
  const [charSpecies, setCharSpecies] = useState("");
  const [charAge, setCharAge] = useState("");
  const [charRole, setCharRole] = useState("");

  // Location fields
  const [locRegion, setLocRegion] = useState("");
  const [locCondition, setLocCondition] = useState("");

  // Organization fields
  const [orgStatus, setOrgStatus] = useState("");
  const [orgTerritory, setOrgTerritory] = useState("");
  const [orgIdeology, setOrgIdeology] = useState("");

  const resetFields = () => {
    setName("");
    setSummary("");
    setCharStatus("");
    setCharSpecies("");
    setCharAge("");
    setCharRole("");
    setLocRegion("");
    setLocCondition("");
    setOrgStatus("");
    setOrgTerritory("");
    setOrgIdeology("");
    setDescription("");
    setSecrets("");
    setNotes("");
    setItemValues({});
    setShowMore(false);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const missing = missingRequiredFields(typeFields, itemValues);
    if (missing.length) {
      setError(`Fill in ${missing.join(", ")} first.`);
      return;
    }

    setSubmitting(true);
    setError(null);

    const body: CreateEntityRequest = {
      type,
      name: name.trim(),
      summary: summary.trim() || undefined,
      description: description.trim() || undefined,
      secrets: secrets.trim() || undefined,
      notes: notes.trim() || undefined,
    };

    if (type === "CHARACTER") {
      body.character = {
        status: charStatus || undefined,
        species: charSpecies || undefined,
        age: charAge.trim() || undefined,
        role: charRole || undefined,
      };
    } else if (type === "LOCATION") {
      body.location = {
        region: locRegion.trim() || undefined,
        condition: locCondition || undefined,
      };
    } else if (type === "ORGANIZATION") {
      body.organization = {
        status: orgStatus || undefined,
        territory: orgTerritory.trim() || undefined,
        ideology: orgIdeology.trim() || undefined,
      };
    } else if (type === "ITEM" && itemTypeId) {
      // Without this the item is created with no custom type, and the type's
      // page — which lists by type — can never show it.
      const fields = Object.fromEntries(
        Object.entries(itemValues).filter(([, v]) => !isEmptyFieldValue(v)),
      );
      body.item = {
        itemTypeId,
        ...(Object.keys(fields).length > 0 && { fields }),
      };
    }

    try {
      const entity = await api<Entity>(`/projects/${projectSlug}/entities`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      resetFields();
      onCreated(entity);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to create entity",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) resetFields();
        onOpenChange(v);
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New {noun}</DialogTitle>
            <DialogDescription>Add to your world</DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            {!defaultType && (
              <div className="space-y-2">
                <Label>Type</Label>
                <Select
                  value={type}
                  onValueChange={(v) => setType(v as EntityType)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select a type" />
                  </SelectTrigger>
                  <SelectContent>
                    {ENTITY_TYPES.map((et) => (
                      <SelectItem key={et.value} value={et.value}>
                        {et.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="ent-name">Name</Label>
              <Input
                id="ent-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name"
                autoFocus
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ent-summary">Summary</Label>
              <ReferenceTextarea
                projectSlug={projectSlug}
                id="ent-summary"
                value={summary}
                onValueChange={(value) => setSummary(value)}
                placeholder="A brief summary..."
                rows={2}
              />
            </div>

            {requiredFields.map(fieldInput)}

            <button
              type="button"
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => setShowMore((v) => !v)}
            >
              {showMore ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
              {showMore ? "Less" : "More details"}
            </button>

            {showMore && (
              <div className="space-y-3">
                {optionalFields.map(fieldInput)}
                <div className="space-y-2">
                  <Label htmlFor="ent-desc">Description</Label>
                  <ReferenceTextarea
                    projectSlug={projectSlug}
                    id="ent-desc"
                    value={description}
                    onValueChange={(value) => setDescription(value)}
                    placeholder="Detailed description..."
                    rows={3}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ent-secrets">Secrets</Label>
                  <ReferenceTextarea
                    projectSlug={projectSlug}
                    id="ent-secrets"
                    value={secrets}
                    onValueChange={(value) => setSecrets(value)}
                    placeholder="Hidden information..."
                    rows={2}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ent-notes">Notes</Label>
                  <ReferenceTextarea
                    projectSlug={projectSlug}
                    id="ent-notes"
                    value={notes}
                    onValueChange={(value) => setNotes(value)}
                    placeholder="Personal notes..."
                    rows={2}
                  />
                </div>
              </div>
            )}

            {/* Character-specific fields */}
            {type === "CHARACTER" && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Status</Label>
                  <Select
                    items={CHARACTER_STATUS_OPTIONS}
                    value={charStatus}
                    onValueChange={(v) => setCharStatus(v ?? "")}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={null}>None</SelectItem>
                      {CHARACTER_STATUS_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Species</Label>
                  <Select
                    items={CHARACTER_SPECIES_OPTIONS}
                    value={charSpecies}
                    onValueChange={(v) => setCharSpecies(v ?? "")}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Species" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={null}>None</SelectItem>
                      {CHARACTER_SPECIES_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Age</Label>
                  <Input
                    value={charAge}
                    onChange={(e) => setCharAge(e.target.value)}
                    placeholder="Age"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Role</Label>
                  <Select
                    items={CHARACTER_ROLE_OPTIONS}
                    value={charRole}
                    onValueChange={(v) => setCharRole(v ?? "")}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Role" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={null}>None</SelectItem>
                      {CHARACTER_ROLE_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {/* Location-specific fields */}
            {type === "LOCATION" && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Region</Label>
                  <Input
                    value={locRegion}
                    onChange={(e) => setLocRegion(e.target.value)}
                    placeholder="e.g. Pacific Northwest"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Condition</Label>
                  <Select
                    items={LOCATION_CONDITION_OPTIONS}
                    value={locCondition}
                    onValueChange={(v) => setLocCondition(v ?? "")}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Condition" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={null}>None</SelectItem>
                      {LOCATION_CONDITION_OPTIONS.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {/* Organization-specific fields */}
            {type === "ORGANIZATION" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Status</Label>
                    <Select
                      items={ORGANIZATION_STATUS_OPTIONS}
                      value={orgStatus}
                      onValueChange={(v) => setOrgStatus(v ?? "")}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={null}>None</SelectItem>
                        {ORGANIZATION_STATUS_OPTIONS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label>Territory</Label>
                    <Input
                      value={orgTerritory}
                      onChange={(e) => setOrgTerritory(e.target.value)}
                      placeholder="Territory"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Ideology</Label>
                  <ReferenceTextarea
                    projectSlug={projectSlug}
                    value={orgIdeology}
                    onValueChange={(value) => setOrgIdeology(value)}
                    placeholder="Core ideology..."
                    rows={2}
                  />
                </div>
              </div>
            )}

            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <DialogFooter className="mt-4">
            <Button type="submit" disabled={submitting || !name.trim()}>
              {submitting ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
