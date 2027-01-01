"use client";

import { useCallback, useEffect, useState } from "react";
import type { EntityListItem, GalleryImage } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { IconGrid } from "@/components/entity-type-icon-picker";
import { LoadFailure } from "@/components/load-failure";
import { useTypeLook } from "@/components/relationships/record-picture";
import { ENTITY_TYPE_ICONS } from "@/components/wiki/entity-image";
import { EntityGallery } from "@/components/workspace/entity-gallery";
import { api } from "@/lib/api";
import { entityTypeIcon } from "@/lib/entity-type-icons";
import { failureMessage } from "@/lib/quests/api";

/** Chooses a record's own icon. An empty name goes back to its type's. */
export function RecordIconDialog({
  entity,
  onChoose,
  onClose,
}: {
  entity: EntityListItem;
  onChoose: (icon: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Icon of {entity.name}</DialogTitle>
        </DialogHeader>
        {entity.imageUrl && (
          <p className="text-sm text-muted-foreground">
            Shown when there is no image.
          </p>
        )}
        <IconGrid
          value={entity.icon ?? ""}
          clearLabel="Use the type's icon"
          onChoose={onChoose}
        />
      </DialogContent>
    </Dialog>
  );
}

/** A record's gallery, to upload images and choose the profile image. */
export function RecordImageDialog({
  projectSlug,
  entity,
  onChanged,
  onClose,
}: {
  projectSlug: string;
  entity: EntityListItem;
  /** Called after each change, which is saved by then. */
  onChanged: () => void;
  onClose: () => void;
}) {
  const { itemType, color } = useTypeLook(entity);
  const [gallery, setGallery] = useState<GalleryImage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<GalleryImage[]>(
        `/projects/${projectSlug}/entities/${entity.slug}/images`,
      ).then(
        (images) => {
          setGallery(images);
          setError(null);
        },
        (failure: unknown) =>
          setError(failureMessage(failure, "load the images")),
      ),
    [projectSlug, entity.slug],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Images of {entity.name}</DialogTitle>
        </DialogHeader>
        {gallery ? (
          <EntityGallery
            projectSlug={projectSlug}
            entitySlug={entity.slug}
            entityName={entity.name}
            icon={
              itemType
                ? entityTypeIcon(itemType.icon)
                : ENTITY_TYPE_ICONS[entity.type]
            }
            iconColor={color}
            gallery={gallery}
            editing
            onAnotherOpens={onClose}
            onChange={(images) => {
              setGallery(images);
              onChanged();
            }}
          />
        ) : error ? (
          <LoadFailure message={error} onRetry={() => void load()} />
        ) : (
          <p className="py-12 text-center text-muted-foreground">Loading...</p>
        )}
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
