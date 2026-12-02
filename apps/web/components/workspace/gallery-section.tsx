"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { EntityGallery } from "./entity-gallery";
import { SectionEditButton } from "./section-edit";

/**
 * The record's image gallery with its own Edit button. The gallery saves
 * each change as it is made, so the open gallery closes with Done instead of
 * Cancel and Save.
 */
export function GallerySection(
  props: Omit<React.ComponentProps<typeof EntityGallery>, "editing">,
) {
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const closedByDone = useRef(false);
  useEffect(() => {
    if (editing || !closedByDone.current) return;
    closedByDone.current = false;
    editButton.current?.focus();
  }, [editing]);
  return (
    <section aria-label="Images">
      <div className="mb-2 flex min-h-7 items-center justify-between gap-3">
        <span className="eyebrow text-muted-foreground">Images</span>
        {editing ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              closedByDone.current = true;
              setEditing(false);
            }}
          >
            <Check />
            Done
          </Button>
        ) : (
          <SectionEditButton
            section={{
              editing,
              open: () => setEditing(true),
              attachEditButton: (button) => {
                editButton.current = button;
              },
            }}
            label="images"
          />
        )}
      </div>
      <EntityGallery {...props} editing={editing} />
    </section>
  );
}
