"use client";

import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Move,
  Star,
  Trash2,
} from "lucide-react";
import type { GalleryImage, ImageCrop } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Textarea } from "@loreum/ui/textarea";
import { CropSurface } from "@/components/gallery/crop-surface";
import { GalleryCaption } from "@/components/gallery/gallery-caption";
import { fillsFrame } from "@/components/gallery/picture";
import { GalleryLightbox } from "@/components/gallery/gallery-lightbox";
import { GalleryStage } from "@/components/gallery/gallery-stage";
import {
  GalleryThumbnails,
  thumbTabId,
} from "@/components/gallery/gallery-thumbnails";
import { SortableGalleryThumbnails } from "@/components/gallery/sortable-gallery-thumbnails";
import { ApiError } from "@/lib/api";
import { useWorldReadOnly } from "@/lib/project-context";
import { CENTERED, cropsImage } from "@/lib/image-crop";
import {
  ACCEPTED_IMAGE_TYPES,
  addToGallery,
  removeFromGallery,
  reorderGallery,
  updateGalleryImage,
  uploadImage,
} from "@/lib/images";
import { useClosesForOthers } from "@/lib/live/open-sections";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { cn } from "@/lib/utils";

// Each bracket overlays the frame's 1px border and shares its corner radius,
// so it traces the rounded corner in amber. The brackets sit outside the
// clipping layer; inside it the rounded edge would cut them to fragments.
const corners = [
  "-left-px -top-px rounded-tl-xl border-l border-t",
  "-right-px -top-px rounded-tr-xl border-r border-t",
  "-bottom-px -left-px rounded-bl-xl border-b border-l",
  "-bottom-px -right-px rounded-br-xl border-b border-r",
] as const;

function message(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

/**
 * An entity's image gallery at the top of the record's rail: a tall 3:4
 * image, with previous and next buttons and a strip of thumbnails when there
 * are several. Clicking the image opens a full-screen viewer. In edit mode
 * the user can upload (button, drag and drop, or paste), label and caption,
 * reorder (by dragging a thumbnail or with the move buttons), remove, and
 * choose the profile image that lists and avatars show. Each change is
 * saved right away as its own history entry; a label or caption is saved
 * when its field loses focus.
 */
export function EntityGallery({
  projectSlug,
  entitySlug,
  entityName,
  icon: Icon,
  iconColor,
  gallery,
  editing,
  onAnotherOpens,
  onChange,
}: {
  projectSlug: string;
  entitySlug: string;
  entityName: string;
  icon: LucideIcon;
  /** The entity type's chosen color for the empty-state icon. */
  iconColor?: string | null;
  gallery: GalleryImage[];
  editing: boolean;
  /**
   * Closes it: called when another section of the page opens, unless a new
   * position, an upload, a label, or a caption isn't saved yet.
   */
  onAnotherOpens: () => void;
  /** Receives the gallery as saved after each change. */
  onChange: (gallery: GalleryImage[]) => void;
}) {
  const readOnly = useWorldReadOnly();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Whether the label or caption field holds text that isn't saved, because
  // its save is still running or failed.
  const [unsavedText, setUnsavedText] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  // A dragged order, shown until its save answers so the thumbnail does not
  // jump back to where it started in the meantime.
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  // The image being repositioned and its unsaved crop. It is dropped when
  // the user picks another image or the gallery leaves edit mode.
  const [repositioning, setRepositioning] = useState<{
    imageId: string;
    crop: ImageCrop;
  } | null>(null);
  const [wasEditing, setWasEditing] = useState(editing);
  if (wasEditing !== editing) {
    setWasEditing(editing);
    setRepositioning(null);
  }
  const fileInput = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const cropHintId = useId();
  // Every save answers with the whole gallery, so saves run one at a time:
  // otherwise an earlier save answering last would show a stale gallery.
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  const images = pendingOrder
    ? pendingOrder.flatMap((id) => gallery.filter((g) => g.imageId === id))
    : gallery;
  // Opens on the profile image until the user picks one; falls back to the
  // profile (or first) image when the picked one is gone.
  const picked = images.findIndex((g) => g.imageId === selectedId);
  const shownIndex =
    picked >= 0
      ? picked
      : Math.max(
          0,
          images.findIndex((g) => g.isProfile),
        );
  const shown = images[shownIndex] ?? null;
  const captionShown =
    !editing && Boolean(shown && (shown.label || shown.caption));
  const cropDraft =
    repositioning && repositioning.imageId === shown?.imageId
      ? repositioning.crop
      : null;
  useClosesForOthers(editing, () => {
    if (!cropDraft && !unsavedText && busy === null) onAnotherOpens();
  });
  // Leaving the page with a moved, unsaved position asks first.
  useUnsavedChangesGuard(
    Boolean(
      shown &&
      cropDraft &&
      (cropDraft.x !== shown.crop.x || cropDraft.y !== shown.crop.y),
    ),
    () => setRepositioning(null),
  );
  // The gallery frame crops only pictures close to its 3:4 shape (others are
  // shown whole); square avatars crop anything that isn't square.
  const frameCrops = Boolean(
    shown && fillsFrame(shown) && cropsImage(shown, 3 / 4),
  );
  const canReposition = Boolean(shown && (frameCrops || cropsImage(shown, 1)));

  function select(index: number) {
    setSelectedId(images[index]?.imageId ?? null);
    setRepositioning(null);
  }

  async function saveCrop(imageId: string, crop: ImageCrop) {
    const saved = await run("Saving...", () =>
      updateGalleryImage(projectSlug, entitySlug, imageId, { crop }),
    );
    if (saved) setRepositioning(null);
  }

  /**
   * Queues a gallery change. With a label, the image shows it as an overlay
   * and the buttons wait; without one (label and caption edits) the fields
   * stay usable, so focus can move between them while a save runs.
   */
  function run(
    label: string | null,
    change: () => Promise<GalleryImage[]>,
  ): Promise<GalleryImage[] | null> {
    const task = saveQueue.current.then(async () => {
      if (label) setBusy(label);
      setError(null);
      try {
        const next = await change();
        onChange(next);
        return next;
      } catch (err) {
        setError(message(err, "Couldn't save the gallery. Try again."));
        return null;
      } finally {
        if (label) setBusy(null);
      }
    });
    saveQueue.current = task;
    return task;
  }

  async function addFiles(files: File[]) {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length) {
      setError("Upload a PNG, JPEG, WebP, or GIF image.");
      return;
    }
    for (const file of images) {
      const next = await run("Uploading...", async () => {
        const uploaded = await uploadImage(projectSlug, file);
        return addToGallery(projectSlug, entitySlug, uploaded.id);
      });
      if (!next) return;
      setSelectedId(next[next.length - 1]?.imageId ?? null);
    }
  }

  // Paste an image anywhere on the page while editing.
  const onPastedFiles = useEffectEvent((files: File[]) => {
    void addFiles(files);
  });
  useEffect(() => {
    if (!editing) return;
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])].filter((f) =>
        f.type.startsWith("image/"),
      );
      if (!files.length) return;
      event.preventDefault();
      onPastedFiles(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [editing]);

  const dropHandlers = editing
    ? {
        onDragOver: (event: React.DragEvent) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDragging(true);
        },
        onDragLeave: () => setDragging(false),
        onDrop: (event: React.DragEvent) => {
          event.preventDefault();
          setDragging(false);
          void addFiles([...event.dataTransfer.files]);
        },
      }
    : {};

  function reorder(order: string[]) {
    setPendingOrder(order);
    void run("Saving...", () =>
      reorderGallery(projectSlug, entitySlug, order),
    ).finally(() => setPendingOrder(null));
  }

  function move(offset: -1 | 1) {
    const order = images.map((g) => g.imageId);
    const to = shownIndex + offset;
    if (!shown || to < 0 || to >= order.length) return;
    [order[shownIndex], order[to]] = [order[to]!, order[shownIndex]!];
    reorder(order);
  }

  // Without images, a compact strip: a tall empty frame would push the
  // record's facts below the fold, most of all on phones.
  if (!gallery.length && !editing) {
    return (
      <div className="hud-grid flex items-center gap-3 rounded-xl border bg-muted/40 px-4 py-3 text-muted-foreground">
        <Icon
          aria-hidden
          className="size-5 shrink-0 opacity-60"
          style={iconColor ? { color: iconColor } : undefined}
        />
        <span className="eyebrow">No images yet</span>
      </div>
    );
  }

  return (
    <div data-testid="entity-gallery">
      <figure
        {...dropHandlers}
        className={cn(
          "relative w-full rounded-xl border bg-muted/40",
          dragging && "border-signal",
        )}
      >
        {corners.map((corner) => (
          <span
            key={corner}
            aria-hidden
            className={cn(
              "pointer-events-none absolute z-10 size-6 border-signal",
              corner,
            )}
          />
        ))}
        <div
          className={cn(
            "relative w-full",
            // An empty drop zone needs less height than a portrait.
            shown ? "aspect-3/4" : "aspect-4/3",
            // The picture's corners round with the frame's, except where
            // the caption continues below it.
            captionShown ? "rounded-t-[11px]" : "rounded-[11px]",
          )}
        >
          {shown && cropDraft && frameCrops ? (
            <>
              <CropSurface
                image={shown}
                crop={cropDraft}
                onChange={(crop) =>
                  setRepositioning({ imageId: shown.imageId, crop })
                }
                sizes="19rem"
                label="Image position in the gallery frame"
                describedBy={cropHintId}
              />
              {busy && <BusyOverlay label={busy} />}
            </>
          ) : shown ? (
            <GalleryStage
              images={images}
              index={shownIndex}
              onSelect={select}
              name={entityName}
              sizes="19rem"
              onOpen={() => setViewerOpen(true)}
              panelId={panelId}
              labelledBy={thumbTabId(panelId, shown.imageId)}
            >
              {busy && <BusyOverlay label={busy} />}
            </GalleryStage>
          ) : (
            <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
              <div className="hud-grid flex size-full flex-col items-center justify-center gap-3 px-6 text-center text-muted-foreground">
                <Icon
                  aria-hidden
                  className="size-10 opacity-60"
                  style={iconColor ? { color: iconColor } : undefined}
                />
                <span className="eyebrow">No images yet</span>
                {/* Hidden from those the API refuses uploads from. */}
                {!readOnly && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => fileInput.current?.click()}
                      disabled={busy !== null}
                    >
                      <ImagePlus />
                      Upload image
                    </Button>
                    <span className="text-xs">
                      Or drop or paste an image here.
                    </span>
                  </>
                )}
              </div>
              {busy && <BusyOverlay label={busy} />}
            </div>
          )}
        </div>
        {/* While editing, the label and caption fields below show them. */}
        {captionShown && shown && <GalleryCaption image={shown} />}
      </figure>

      {images.length > 1 && (
        <div className="mt-3">
          {editing ? (
            <SortableGalleryThumbnails
              images={images}
              index={shownIndex}
              onSelect={select}
              name={entityName}
              panelId={panelId}
              onReorder={(order) => {
                if (busy === null) reorder(order);
              }}
            />
          ) : (
            <GalleryThumbnails
              images={images}
              index={shownIndex}
              onSelect={select}
              name={entityName}
              panelId={panelId}
            />
          )}
        </div>
      )}

      <GalleryLightbox
        images={images}
        index={shownIndex}
        onSelect={select}
        name={entityName}
        open={viewerOpen}
        onOpenChange={setViewerOpen}
      />

      {editing && (
        <div className="mt-3 space-y-3">
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES.join(",")}
            multiple
            hidden
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void addFiles(files);
            }}
          />
          {shown && cropDraft && (
            <RepositionPanel
              image={shown}
              crop={cropDraft}
              hintId={cropHintId}
              frameCrops={frameCrops}
              busy={busy !== null}
              onChange={(crop) =>
                setRepositioning({ imageId: shown.imageId, crop })
              }
              onCancel={() => setRepositioning(null)}
              onSave={() => void saveCrop(shown.imageId, cropDraft)}
            />
          )}
          {shown && !cropDraft && (
            <GalleryEntryEditor
              key={shown.imageId}
              image={shown}
              onUnsavedChange={setUnsavedText}
              onSave={(change) =>
                run(null, () =>
                  updateGalleryImage(
                    projectSlug,
                    entitySlug,
                    shown.imageId,
                    change,
                  ),
                )
              }
            />
          )}
          {shown && !cropDraft && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInput.current?.click()}
                disabled={busy !== null}
              >
                <ImagePlus />
                Add image
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null || shown.isProfile}
                onClick={() =>
                  void run("Saving...", () =>
                    updateGalleryImage(projectSlug, entitySlug, shown.imageId, {
                      isProfile: true,
                    }),
                  )
                }
              >
                <Star />
                {shown.isProfile ? "Profile image" : "Set as profile image"}
              </Button>
              {canReposition && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() =>
                    setRepositioning({
                      imageId: shown.imageId,
                      crop: shown.crop,
                    })
                  }
                >
                  <Move />
                  Reposition
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Move earlier"
                disabled={busy !== null || shownIndex === 0}
                onClick={() => {
                  setSelectedId(shown.imageId);
                  move(-1);
                }}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Move later"
                disabled={busy !== null || shownIndex === images.length - 1}
                onClick={() => {
                  setSelectedId(shown.imageId);
                  move(1);
                }}
              >
                <ChevronRight />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove image"
                className="text-muted-foreground hover:text-destructive"
                disabled={busy !== null}
                onClick={() => {
                  setSelectedId(null);
                  void run("Removing...", () =>
                    removeFromGallery(projectSlug, entitySlug, shown.imageId),
                  );
                }}
              >
                <Trash2 />
              </Button>
            </div>
          )}
          {images.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Drop or paste an image to add it, and drag a thumbnail to reorder.
              The profile image is what lists and search show.
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function BusyOverlay({ label }: { label: string }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/70 text-sm">
      {label}
    </div>
  );
}

/**
 * Repositioning one image: a square preview of how avatars crop it, which
 * the user can drag as well as the gallery frame above, and the buttons that
 * save the position or leave it as it was.
 */
function RepositionPanel({
  image,
  crop,
  hintId,
  frameCrops,
  busy,
  onChange,
  onCancel,
  onSave,
}: {
  image: GalleryImage;
  crop: ImageCrop;
  hintId: string;
  /** Whether the gallery frame above is draggable too. */
  frameCrops: boolean;
  busy: boolean;
  onChange: (crop: ImageCrop) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const centered = crop.x === CENTERED.x && crop.y === CENTERED.y;
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <div className="relative size-24 shrink-0 overflow-hidden rounded-lg border bg-muted">
          <CropSurface
            image={image}
            crop={crop}
            onChange={onChange}
            sizes="96px"
            label="Image position in square avatars"
            describedBy={hintId}
          />
        </div>
        <div className="space-y-1 text-xs text-muted-foreground">
          <p className="text-sm font-medium text-foreground">Avatar preview</p>
          <p id={hintId}>
            {frameCrops
              ? "Drag the image here or in the frame above, or use the arrow keys, to choose what stays in view."
              : "Drag the image, or use the arrow keys, to choose what stays in view."}{" "}
            Lists and search show this square.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="mr-auto"
          disabled={busy || centered}
          onClick={() => onChange(CENTERED)}
        >
          Center
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button onClick={onSave} disabled={busy}>
          Save position
        </Button>
      </div>
    </div>
  );
}

/** Label and caption of one image, saved when a field loses focus. */
function GalleryEntryEditor({
  image,
  onUnsavedChange,
  onSave,
}: {
  image: GalleryImage;
  /**
   * Receives whether a field differs from what is saved, also while it is
   * being saved. False once the fields are gone.
   */
  onUnsavedChange: (unsaved: boolean) => void;
  /** Saves the change; settles once the save answers. */
  onSave: (change: {
    label?: string | null;
    caption?: string | null;
  }) => Promise<unknown>;
}) {
  const [label, setLabel] = useState(image.label ?? "");
  const [caption, setCaption] = useState(image.caption ?? "");
  // The text each field sent to be saved, until the save answers.
  const [sending, setSending] = useState<{ label?: string; caption?: string }>(
    {},
  );
  const unsaved = (field: "label" | "caption", typed: string) =>
    typed.trim() !== (image[field] ?? "");
  const unsent = (field: "label" | "caption", typed: string) =>
    unsaved(field, typed) && typed.trim() !== sending[field];
  const anyUnsaved = unsaved("label", label) || unsaved("caption", caption);
  useEffect(() => {
    onUnsavedChange(anyUnsaved);
    return () => onUnsavedChange(false);
  }, [anyUnsaved, onUnsavedChange]);
  // Closing the tab or reloading does not move focus, so the fields would
  // not save; leaving asks while either holds text not yet sent.
  useUnsavedChangesGuard(
    unsent("label", label) || unsent("caption", caption),
    () => {
      setLabel(image.label ?? "");
      setCaption(image.caption ?? "");
    },
  );

  const save = (field: "label" | "caption", typed: string) => {
    const text = typed.trim();
    if (!unsaved(field, typed)) return;
    setSending((current) => ({ ...current, [field]: text }));
    void onSave({ [field]: text || null }).finally(() =>
      setSending((current) => ({ ...current, [field]: undefined })),
    );
  };

  return (
    <div className="space-y-2">
      <Input
        aria-label="Image label"
        placeholder="Label, e.g. Clone Wars"
        maxLength={60}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => save("label", label)}
      />
      <Textarea
        aria-label="Image caption"
        placeholder="Caption"
        maxLength={1000}
        rows={2}
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
        onBlur={() => save("caption", caption)}
      />
    </div>
  );
}
