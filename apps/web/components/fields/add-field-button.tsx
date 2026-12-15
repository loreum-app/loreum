"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@loreum/ui/button";
import {
  EntityFieldSchemaDialog,
  type FieldSchemaTarget,
} from "@/components/dialogs/entity-field-schema-dialog";
import { useWorldReadOnly } from "@/lib/project-context";

/**
 * "Add custom field" at the foot of a record's facts, opening the field
 * editor of the record's type: a built-in type's custom fields or a custom
 * type's fields. Used by every record page, so adding a field works the same
 * for characters, locations, organizations, and custom types. Hidden in a
 * read-only world, where the API refuses schema changes.
 */
export function AddFieldButton({
  projectSlug,
  target,
  entityTypeLabel,
  onClosed,
}: {
  projectSlug: string;
  target: FieldSchemaTarget;
  /** Plural name of the type, e.g. "Characters" or "Starships". */
  entityTypeLabel: string;
  /** Called when the editor closes, saved or not, to reload the fields. */
  onClosed?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const readOnly = useWorldReadOnly();
  if (readOnly) return null;
  return (
    <div className="px-2 pb-2">
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Plus />
        Add custom field
      </Button>
      <EntityFieldSchemaDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onClosed?.();
        }}
        projectSlug={projectSlug}
        target={target}
        entityTypeLabel={entityTypeLabel}
      />
    </div>
  );
}
