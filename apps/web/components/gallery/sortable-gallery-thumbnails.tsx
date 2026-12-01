"use client";

import type { ComponentProps } from "react";
import {
  closestCenter,
  DndContext,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { reorderAnnouncements } from "@/components/storyboard/sortable";
import { GalleryThumbnails, type ThumbWrapper } from "./gallery-thumbnails";
import { pictureName } from "./picture";

const SortableThumb: ThumbWrapper = ({ imageId, children }) => {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: imageId });
  // dnd-kit's own attributes (role="button", aria-roledescription) are left
  // off: they would replace the thumbnail's tab role. Keyboard users reorder
  // with the Move earlier and Move later buttons instead.
  return children({
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition },
    className: isDragging ? "z-10 shadow-lg" : undefined,
    ...listeners,
  });
};

/**
 * The thumbnail strip with drag to reorder, for edit mode. A mouse drag
 * starts after a 6px move and a touch drag after a 250ms press, so clicks
 * and taps still select and a quick swipe still scrolls the page.
 * `onReorder` receives every image id in the new order.
 */
export function SortableGalleryThumbnails({
  onReorder,
  ...props
}: ComponentProps<typeof GalleryThumbnails> & {
  onReorder: (imageIds: string[]) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 5 },
    }),
  );
  const ids = props.images.map((image) => image.imageId);
  const nameOf = (id: string | number) => {
    const i = ids.indexOf(String(id));
    const image = props.images[i];
    return image ? pictureName(image, i) : "the image";
  };
  return (
    <DndContext
      sensors={sensors}
      accessibility={{ announcements: reorderAnnouncements(nameOf) }}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id) return;
        const from = ids.indexOf(String(active.id));
        const to = ids.indexOf(String(over.id));
        if (from < 0 || to < 0) return;
        onReorder(arrayMove(ids, from, to));
      }}
    >
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <GalleryThumbnails {...props} Wrapper={SortableThumb} />
      </SortableContext>
    </DndContext>
  );
}
