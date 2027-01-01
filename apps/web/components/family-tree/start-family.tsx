"use client";

import { useEffect, useState } from "react";
import type { EntityListItem } from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import { usePickerCreate } from "@/components/dialogs/picker-create-dialog";
import { api } from "@/lib/api";
import { writeFamilyAddress } from "@/lib/family-tree/address";

/** Starts a tree with a character who has no family yet. */
export function StartFamily({ projectSlug }: { projectSlug: string }) {
  const [characters, setCharacters] = useState<EntityListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { openCreate, dialog } = usePickerCreate(projectSlug);

  useEffect(() => {
    let stale = false;
    api<EntityListItem[]>(`/projects/${projectSlug}/entities`).then(
      (entities) => {
        if (stale) return;
        setCharacters(entities.filter(({ type }) => type === "CHARACTER"));
      },
      (reason: unknown) => {
        if (stale) return;
        const message =
          reason instanceof Error ? reason.message : String(reason);
        setError(`The characters couldn't load. ${message}`);
      },
    );
    return () => {
      stale = true;
    };
  }, [projectSlug]);

  const start = (slug: string) => writeFamilyAddress({ person: slug });

  return (
    <div className="w-full max-w-xs space-y-2 text-left">
      <Label htmlFor="start-family">Start with</Label>
      <Combobox
        id="start-family"
        options={characters.map(({ slug, name }) => ({
          value: slug,
          label: name,
        }))}
        value=""
        onValueChange={start}
        onCreate={(name) =>
          openCreate({
            kind: "entity",
            entityType: "CHARACTER",
            name,
            onCreated: ({ slug }) => start(slug),
          })
        }
        createLabel="New character"
        placeholder="Choose a character"
        searchPlaceholder="Search characters..."
        emptyMessage="No character matches."
        className="pointer-coarse:h-11"
      />
      {error !== null && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {dialog}
    </div>
  );
}
