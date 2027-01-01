"use client";

import { useRouter } from "next/navigation";
import type { EntityType, MapPlace } from "@loreum/types";
import { CreateEntityDialog } from "@/components/dialogs/create-entity-dialog";
import { CreateLoreArticleDialog } from "@/components/dialogs/create-lore-article-dialog";
import { CreateRelationshipDialog } from "@/components/dialogs/create-relationship-dialog";
import { CreateTimelineEventDialog } from "@/components/dialogs/create-timeline-event-dialog";
import { CreateWorkDialog } from "@/components/dialogs/create-work-dialog";
import { MapFormDialog } from "@/components/maps/map-form-dialog";
import { NewQuestDialog } from "@/components/quests/new-quest-dialog";
import { audienceLabel } from "@/lib/members";
import { useProject } from "@/lib/project-context";
import { questHref } from "@/lib/quests/api";
import { entityPath } from "@/lib/references";

/** A record to make, with what its form needs from the world. */
export type NewRecord =
  | {
      kind: "entity";
      type: EntityType;
      /** The custom type of an item. */
      itemType?: { id: string; slug: string };
    }
  | { kind: "relationship" }
  | { kind: "event" }
  | { kind: "map"; locations: MapPlace[] }
  | { kind: "lore"; categories: string[] }
  | { kind: "work" }
  | { kind: "quest" };

/**
 * The same form that the record's own page opens. The new record's page
 * follows once it is saved.
 */
export function CreateRecordDialog({
  record,
  onClose,
}: {
  record: NewRecord;
  onClose: () => void;
}) {
  const router = useRouter();
  const { project } = useProject();
  const base = `/projects/${project.slug}`;
  const dialog = {
    open: true,
    onOpenChange: (open: boolean) => {
      if (!open) onClose();
    },
    projectSlug: project.slug,
  };
  const show = (href: string) => {
    onClose();
    router.push(href);
  };

  switch (record.kind) {
    case "entity":
      return (
        <CreateEntityDialog
          {...dialog}
          defaultType={record.type}
          itemTypeId={record.itemType?.id}
          onCreated={(entity) =>
            show(
              entityPath(
                project.slug,
                entity.type,
                record.itemType?.slug ?? null,
                entity.slug,
              ),
            )
          }
        />
      );
    case "relationship":
      return (
        <CreateRelationshipDialog
          {...dialog}
          onCreated={() => show(`${base}/relationships?view=list`)}
        />
      );
    case "event":
      return (
        <CreateTimelineEventDialog
          {...dialog}
          onCreated={(event) =>
            show(`${base}/timeline?event=${encodeURIComponent(event.id)}`)
          }
        />
      );
    case "map":
      return (
        <MapFormDialog
          {...dialog}
          locations={record.locations}
          onSaved={(map) =>
            show(`${base}/maps/${encodeURIComponent(map.slug)}`)
          }
        />
      );
    case "lore":
      return (
        <CreateLoreArticleDialog
          {...dialog}
          categories={record.categories}
          onCreated={(article) => show(`${base}/lore/${article.slug}`)}
        />
      );
    case "work":
      return (
        <CreateWorkDialog
          {...dialog}
          onCreated={(work) => show(`${base}/storyboard/works/${work.slug}`)}
        />
      );
    case "quest":
      return (
        <NewQuestDialog
          {...dialog}
          audience={audienceLabel(project.kind)}
          onCreated={(quest) => show(questHref(project.slug, quest.slug))}
        />
      );
  }
}
