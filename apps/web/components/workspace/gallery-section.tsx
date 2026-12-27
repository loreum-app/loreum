"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@loreum/ui/button";
import { useCloseOtherSections } from "@/lib/live/open-sections";
import { EntityGallery } from "./entity-gallery";
import { SectionEditButton } from "./section-edit";
import { SmoothHeight } from "./smooth-height";

/**
 * The record's image gallery with its own Edit button. The gallery saves
 * each change as it is made, so the open gallery closes with a Done button
 * beneath its controls, where other sections show Cancel and Save.
 */
export function GallerySection(
  props: Omit<
    React.ComponentProps<typeof EntityGallery>,
    "editing" | "onAnotherOpens"
  >,
) {
  const closeOthers = useCloseOtherSections();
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
        <SectionEditButton
          section={{
            editing,
            open: () => {
              closeOthers();
              setEditing(true);
            },
            attachEditButton: (button) => {
              editButton.current = button;
            },
          }}
          label="images"
        />
      </div>
      <SmoothHeight view={editing}>
        <EntityGallery
          {...props}
          editing={editing}
          onAnotherOpens={() => setEditing(false)}
        />
        {editing && (
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              Changes are saved as you make them.
            </p>
            <Button
              onClick={() => {
                closedByDone.current = true;
                setEditing(false);
              }}
            >
              Done
            </Button>
          </div>
        )}
      </SmoothHeight>
    </section>
  );
}
