"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import { EntityTypeIconPicker } from "@/components/entity-type-icon-picker";
import { entityTypeIcon } from "@/lib/entity-type-icons";
import { useCloseOtherSections } from "@/lib/live/open-sections";
import { useCanAuthor } from "@/lib/project-context";
import { failureMessage } from "@/lib/quests/api";
import { EntityGallery } from "./entity-gallery";
import { SectionEditButton } from "./section-edit";
import { SmoothHeight } from "./smooth-height";

/**
 * The record's image gallery with its own Edit button. The gallery saves
 * each change as it is made, so the open gallery closes with a Done button
 * beneath its controls, where other sections show Cancel and Save. Authors
 * choose the record's own icon here too, while it is open or has no images.
 */
export function GallerySection({
  ownIcon,
  onIconChange,
  ...props
}: Omit<
  React.ComponentProps<typeof EntityGallery>,
  "editing" | "onAnotherOpens"
> & {
  /** The record's own icon, by name; null shows its type's. */
  ownIcon: string | null;
  onIconChange: (icon: string | null) => Promise<unknown>;
}) {
  const canAuthor = useCanAuthor();
  const iconId = useId();
  const [iconError, setIconError] = useState<string | null>(null);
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
          icon={ownIcon ? entityTypeIcon(ownIcon) : props.icon}
          editing={editing}
          onAnotherOpens={() => setEditing(false)}
        />
        {canAuthor && (editing || props.gallery.length === 0) && (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center gap-3">
              <Label htmlFor={iconId}>Icon</Label>
              <div className="min-w-0 flex-1">
                <EntityTypeIconPicker
                  id={iconId}
                  value={ownIcon ?? ""}
                  color={props.iconColor}
                  typeIcon={props.icon}
                  onChange={(name) => {
                    setIconError(null);
                    onIconChange(name || null).catch((error: unknown) =>
                      setIconError(failureMessage(error, "save the icon")),
                    );
                  }}
                />
              </div>
            </div>
            {props.gallery.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Shown when there is no image.
              </p>
            )}
            {iconError && (
              <p role="alert" className="text-xs text-destructive">
                {iconError}
              </p>
            )}
          </div>
        )}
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
