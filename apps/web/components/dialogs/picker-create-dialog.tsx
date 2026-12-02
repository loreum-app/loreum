"use client";

import { useState } from "react";
import type {
  Entity,
  EntityType,
  Plotline,
  TimelineEvent,
} from "@loreum/types";
import { CreateEntityDialog } from "./create-entity-dialog";
import { CreatePlotlineDialog } from "./create-plotline-dialog";
import { CreateTimelineEventDialog } from "./create-timeline-event-dialog";

/** What a picker's create row asks for, and where the created item goes. */
export type PickerCreateRequest =
  | {
      kind: "entity";
      /** Fixes the entity type; omitted, the dialog lets the user choose. */
      entityType?: EntityType;
      /** For an ITEM, the custom type the new item belongs to. */
      itemTypeId?: string;
      name: string;
      onCreated: (entity: Entity) => void;
    }
  | {
      kind: "timeline-event";
      name: string;
      onCreated: (event: TimelineEvent) => void;
    }
  | {
      kind: "plotline";
      name: string;
      onCreated: (plotline: Plotline) => void;
    };

interface ActiveRequest {
  request: PickerCreateRequest;
  open: boolean;
  /** Remounts the dialog per request so it starts from the request's name. */
  key: number;
}

/**
 * Opens the matching create dialog for a picker's create row. Render the
 * returned `dialog` once in the page and pass `openCreate` a request from each
 * picker's `onCreate`. The request's `onCreated` runs after the item is saved,
 * which is where the caller adds it to the picker's options and selects it.
 */
export function usePickerCreate(projectSlug: string) {
  const [active, setActive] = useState<ActiveRequest | null>(null);

  const openCreate = (request: PickerCreateRequest) =>
    setActive((prev) => ({ request, open: true, key: (prev?.key ?? 0) + 1 }));

  const onOpenChange = (open: boolean) =>
    setActive((prev) => (prev ? { ...prev, open } : prev));

  let dialog: React.ReactNode = null;
  if (active) {
    const { request, open, key } = active;
    switch (request.kind) {
      case "entity":
        dialog = (
          <CreateEntityDialog
            key={key}
            open={open}
            onOpenChange={onOpenChange}
            projectSlug={projectSlug}
            defaultType={request.entityType}
            itemTypeId={request.itemTypeId}
            initialName={request.name}
            onCreated={(entity) => {
              request.onCreated(entity);
              onOpenChange(false);
            }}
          />
        );
        break;
      case "timeline-event":
        dialog = (
          <CreateTimelineEventDialog
            key={key}
            open={open}
            onOpenChange={onOpenChange}
            projectSlug={projectSlug}
            initialName={request.name}
            onCreated={(event) => {
              request.onCreated(event);
              onOpenChange(false);
            }}
          />
        );
        break;
      case "plotline":
        dialog = (
          <CreatePlotlineDialog
            key={key}
            open={open}
            onOpenChange={onOpenChange}
            projectSlug={projectSlug}
            initialName={request.name}
            onCreated={(plotline) => {
              request.onCreated(plotline);
              onOpenChange(false);
            }}
          />
        );
        break;
    }
  }

  return { openCreate, dialog };
}
