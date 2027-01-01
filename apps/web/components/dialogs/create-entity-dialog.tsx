"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import type {
  Entity,
  CreateEntityRequest,
  FieldDefinition,
  FieldType,
} from "@loreum/types";
import { FieldInput } from "@/components/fields/field-input";
import { useEntityOptions } from "@/components/fields/use-entity-options";
import { useCustomTypes } from "@/lib/custom-types-context";
import { useSpeciesLinkField } from "@/lib/use-species-link-field";
import { singularTypeName } from "@/lib/type-noun";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";
import { EMPTY_SECTIONED_TEXT, sectionsToCreate } from "@/lib/text-sections";
import {
  isEmptyFieldValue,
  missingRequiredFields,
  orderFieldsBySection,
  type FieldValues,
} from "@/lib/field-values";
import { Button } from "@loreum/ui/button";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { knowledgeToSave, KNOWN_TO_EVERYONE } from "@/lib/knowledge";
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
import { SuggestedValuePicker } from "@/components/fields/suggested-value-picker";
import {
  CHARACTER_ROLE_OPTIONS,
  CHARACTER_SPECIES_OPTIONS,
  LOCATION_CONDITION_OPTIONS,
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
  /** Values the type's fields start with. Read on mount only, as the name is. */
  initialFields?: FieldValues;
  /** Said under the title, in place of the usual line. */
  description?: string;
  /** Saves the entity, for a caller that saves something else with it. */
  create?: (body: CreateEntityRequest) => Promise<Entity>;
  onCreated: (entity: Entity) => void;
}

const NO_FIELDS: FieldDefinition[] = [];
const NO_VALUES: FieldValues = {};
/** Fields that take the dialog's full width; the others share a row. */
const WIDE_FIELDS: FieldType[] = ["textarea", "table"];

export function CreateEntityDialog({
  open,
  onOpenChange,
  projectSlug,
  defaultType,
  itemTypeId,
  initialName,
  initialFields = NO_VALUES,
  description: dialogDescription = "Add to your world",
  create,
  onCreated,
}: CreateEntityDialogProps) {
  const [name, setName] = useState(initialName ?? "");
  const [summary, setSummary] = useState("");
  const [type, setType] = useState<EntityType>(defaultType ?? "CHARACTER");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [description, setDescription] = useState(EMPTY_SECTIONED_TEXT);
  const [secrets, setSecrets] = useState("");
  const [notes, setNotes] = useState(EMPTY_SECTIONED_TEXT);
  const [knowledge, setKnowledge] = useState(KNOWN_TO_EVERYONE);

  // Custom type fields, when creating an item of a type that has them;
  // required ones are asked for up front.
  const { types: customTypes } = useCustomTypes();
  const customType = customTypes?.find((t) => t.id === itemTypeId);
  const itemFieldSchema = customType?.fieldSchema ?? NO_FIELDS;
  // "New starship" for a Starships type, matching its list page's button.
  const noun =
    type === "ITEM" && customType
      ? singularTypeName(customType.name)
      : defaultType
        ? (ENTITY_TYPES.find(
            (t) => t.value === defaultType,
          )?.label?.toLowerCase() ?? "entity")
        : "entity";
  const typeFields =
    type === "ITEM" && itemTypeId ? orderFieldsBySection(itemFieldSchema) : [];
  const [itemValues, setItemValues] = useState<FieldValues>(initialFields);
  // A world with ready-made species links a character to a record.
  const speciesField = useSpeciesLinkField(
    projectSlug,
    open && type === "CHARACTER",
  );
  const [speciesId, setSpeciesId] = useState<unknown>(null);
  const linkFields = speciesField ? [speciesField] : NO_FIELDS;
  const { entities: entityOptions } = useEntityOptions(
    projectSlug,
    !open ? NO_FIELDS : type === "CHARACTER" ? linkFields : typeFields,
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
  const [charSpecies, setCharSpecies] = useState("");
  const [charAge, setCharAge] = useState("");
  const [charRole, setCharRole] = useState("");

  // Location fields
  const [locRegion, setLocRegion] = useState("");
  const [locCondition, setLocCondition] = useState("");

  // Organization fields
  const [orgTerritory, setOrgTerritory] = useState("");
  const [orgIdeology, setOrgIdeology] = useState("");

  const resetFields = () => {
    setName(initialName ?? "");
    setSummary("");
    setCharSpecies("");
    setSpeciesId(null);
    setCharAge("");
    setCharRole("");
    setLocRegion("");
    setLocCondition("");
    setOrgTerritory("");
    setOrgIdeology("");
    setDescription(EMPTY_SECTIONED_TEXT);
    setSecrets("");
    setNotes(EMPTY_SECTIONED_TEXT);
    setItemValues(initialFields);
    setKnowledge(KNOWN_TO_EVERYONE);
    setShowMore(false);
    setError(null);
  };

  const dirty =
    name !== (initialName ?? "") ||
    type !== (defaultType ?? "CHARACTER") ||
    knowledge.secret ||
    knowledge.grants !== null ||
    [
      summary,
      description.text,
      secrets,
      notes.text,
      charSpecies,
      charAge,
      charRole,
      locRegion,
      locCondition,
      orgTerritory,
      orgIdeology,
    ].some((value) => value !== "") ||
    !isEmptyFieldValue(speciesId) ||
    Object.entries(itemValues).some(
      ([key, value]) =>
        value !== initialFields[key] &&
        !(isEmptyFieldValue(value) && isEmptyFieldValue(initialFields[key])),
    );
  const guardedOpenChange = useDialogCloseGuard(
    open,
    dirty,
    (next) => {
      if (!next) resetFields();
      onOpenChange(next);
    },
    resetFields,
  );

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
      description: description.text.trim() || undefined,
      secrets: secrets.trim() || undefined,
      notes: notes.text.trim() || undefined,
      ...sectionsToCreate({ description, notes }),
      secret: knowledge.secret,
      ...knowledgeToSave(knowledge.grants),
    };

    if (type === "CHARACTER") {
      body.character = {
        ...(speciesField
          ? !isEmptyFieldValue(speciesId) && {
              customFields: { [speciesField.key]: speciesId },
            }
          : { species: charSpecies || undefined }),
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
      const entity = create
        ? await create(body)
        : await api<Entity>(`/projects/${projectSlug}/entities`, {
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
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent
        className={cn(
          "max-h-[85vh] overflow-y-auto",
          showMore ? "sm:max-w-4xl" : "sm:max-w-3xl",
        )}
      >
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>New {noun}</DialogTitle>
            <DialogDescription>{dialogDescription}</DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-4">
            {!defaultType && (
              <div className="space-y-2">
                <Label>Type</Label>
                <Select
                  items={ENTITY_TYPES}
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
                {optionalFields.length > 0 && (
                  <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {optionalFields.map((field) => (
                      <div
                        key={field.key}
                        className={cn(
                          "min-w-0",
                          WIDE_FIELDS.includes(field.type) && "col-span-full",
                        )}
                      >
                        {fieldInput(field)}
                      </div>
                    ))}
                  </div>
                )}
                <div className="space-y-2">
                  <Label htmlFor="ent-desc">Description</Label>
                  <ReferenceTextarea
                    projectSlug={projectSlug}
                    id="ent-desc"
                    value={description.text}
                    sections={description.sections}
                    onValueChange={(text, sections) =>
                      setDescription((current) => ({
                        ...current,
                        text,
                        sections,
                      }))
                    }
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
                    value={notes.text}
                    sections={notes.sections}
                    onValueChange={(text, sections) =>
                      setNotes((current) => ({ ...current, text, sections }))
                    }
                    placeholder="Notes for you and your co-authors. Readers and players never see them."
                    rows={2}
                  />
                </div>
              </div>
            )}

            {/* Character-specific fields */}
            {type === "CHARACTER" && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  {speciesField ? (
                    <FieldInput
                      field={speciesField}
                      value={speciesId}
                      entities={entityOptions}
                      idPrefix="new-entity"
                      onChange={setSpeciesId}
                    />
                  ) : (
                    <>
                      <Label htmlFor="new-entity-species">Species</Label>
                      <SuggestedValuePicker
                        id="new-entity-species"
                        label="Species"
                        options={CHARACTER_SPECIES_OPTIONS}
                        value={charSpecies}
                        onValueChange={setCharSpecies}
                        placeholder="Species"
                      />
                    </>
                  )}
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
                  <Label htmlFor="new-entity-role">Role</Label>
                  <SuggestedValuePicker
                    id="new-entity-role"
                    label="Role"
                    options={CHARACTER_ROLE_OPTIONS}
                    value={charRole}
                    onValueChange={setCharRole}
                    placeholder="Role"
                  />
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
                  <Label htmlFor="new-entity-condition">Condition</Label>
                  <SuggestedValuePicker
                    id="new-entity-condition"
                    label="Condition"
                    options={LOCATION_CONDITION_OPTIONS}
                    value={locCondition}
                    onValueChange={setLocCondition}
                    placeholder="Condition"
                  />
                </div>
              </div>
            )}

            {/* Organization-specific fields */}
            {type === "ORGANIZATION" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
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

            <WhoKnows
              id="entity-secret"
              projectSlug={projectSlug}
              kind="entity"
              recordId={null}
              value={knowledge}
              onChange={setKnowledge}
            />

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
