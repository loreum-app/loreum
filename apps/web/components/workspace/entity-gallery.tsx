"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Star,
  Trash2,
} from "lucide-react";
import type { GalleryImage } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Textarea } from "@loreum/ui/textarea";
import { ApiError } from "@/lib/api";
import {
  ACCEPTED_IMAGE_TYPES,
  addToGallery,
  removeFromGallery,
  reorderGallery,
  responsiveImage,
  updateGalleryImage,
  uploadImage,
} from "@/lib/images";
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

/** Tab text for an image without a label. */
function tabName(image: GalleryImage, index: number) {
  return image.label ?? `Image ${index + 1}`;
}

/**
 * Pictures close to the 3:4 frame fill it; others (a wide turnaround sheet,
 * a tall banner) are shown whole so nothing important is cropped away.
 */
function fillsFrame(image: GalleryImage) {
  const ratio = image.width / image.height;
  return ratio >= 0.6 && ratio <= 0.9;
}

function message(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

/**
 * An entity's image gallery at the top of the record's rail: a tall 3:4
 * image, with a tab per image when there are several. In edit mode the user
 * can upload (button, drag and drop, or paste), label and caption, reorder,
 * remove, and choose the profile image that lists and avatars show. Each
 * change is saved right away as its own history entry, separate from the
 * page's Save.
 */
export function EntityGallery({
  projectSlug,
  entitySlug,
  entityName,
  icon: Icon,
  iconColor,
  gallery,
  editing,
  onChange,
}: {
  projectSlug: string;
  entitySlug: string;
  entityName: string;
  icon: LucideIcon;
  /** A custom type's color for the empty-state icon. */
  iconColor?: string | null;
  gallery: GalleryImage[];
  editing: boolean;
  /** Receives the gallery as saved after each change. */
  onChange: (gallery: GalleryImage[]) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // Every save answers with the whole gallery, so saves run one at a time:
  // otherwise an earlier save answering last would show a stale gallery.
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  // Opens on the profile image until the user picks a tab; falls back to
  // the profile (or first) image when the picked one is gone.
  const picked = gallery.findIndex((g) => g.imageId === selectedId);
  const shownIndex =
    picked >= 0
      ? picked
      : Math.max(
          0,
          gallery.findIndex((g) => g.isProfile),
        );
  const shown = gallery[shownIndex] ?? null;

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

  function move(offset: -1 | 1) {
    const order = gallery.map((g) => g.imageId);
    const to = shownIndex + offset;
    if (!shown || to < 0 || to >= order.length) return;
    [order[shownIndex], order[to]] = [order[to]!, order[shownIndex]!];
    void run("Saving...", () => reorderGallery(projectSlug, entitySlug, order));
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
      <div
        {...dropHandlers}
        className={cn(
          "relative w-full rounded-xl border bg-muted/40",
          // An empty drop zone needs less height than a portrait.
          shown ? "aspect-3/4" : "aspect-4/3",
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
          role={gallery.length > 1 ? "tabpanel" : undefined}
          id="entity-gallery-panel"
          className="absolute inset-0 overflow-hidden rounded-[inherit]"
        >
          {shown ? (
            // Loaded directly from the API, so the browser sends the session
            // cookie a private world's images need.
            // eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage
            <img
              key={shown.imageId}
              {...responsiveImage(shown.url, 640, "19rem")}
              alt={shown.caption ?? shown.label ?? entityName}
              decoding="async"
              className={cn(
                "absolute inset-0 size-full",
                fillsFrame(shown) ? "object-cover" : "object-contain",
              )}
            />
          ) : (
            <div className="hud-grid flex size-full flex-col items-center justify-center gap-3 px-6 text-center text-muted-foreground">
              <Icon
                aria-hidden
                className="size-10 opacity-60"
                style={iconColor ? { color: iconColor } : undefined}
              />
              <span className="eyebrow">No images yet</span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileInput.current?.click()}
                disabled={busy !== null}
              >
                <ImagePlus />
                Upload image
              </Button>
              <span className="text-xs">Or drop or paste an image here.</span>
            </div>
          )}
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center bg-background/70 text-sm">
              {busy}
            </div>
          )}
        </div>
      </div>

      {shown?.caption && !editing && (
        <p className="mt-2 text-sm text-muted-foreground">{shown.caption}</p>
      )}

      {gallery.length > 1 && (
        <div
          role="tablist"
          aria-label={`Images of ${entityName}`}
          className="mt-3 flex flex-wrap gap-1.5"
        >
          {gallery.map((image, index) => (
            <button
              key={image.imageId}
              type="button"
              role="tab"
              aria-selected={index === shownIndex}
              aria-controls="entity-gallery-panel"
              onClick={() => setSelectedId(image.imageId)}
              className={cn(
                "flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors",
                index === shownIndex
                  ? "border-signal text-foreground"
                  : "text-muted-foreground hover:bg-muted",
              )}
            >
              {image.isProfile && (
                <Star aria-label="Profile image" className="size-3" />
              )}
              {tabName(image, index)}
            </button>
          ))}
        </div>
      )}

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
          {shown && (
            <GalleryEntryEditor
              key={shown.imageId}
              image={shown}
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
          {shown && (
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
                disabled={busy !== null || shownIndex === gallery.length - 1}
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
          {gallery.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Drop or paste an image to add it. The profile image is what lists
              and search show.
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

/** Label and caption of one image, saved when a field loses focus. */
function GalleryEntryEditor({
  image,
  onSave,
}: {
  image: GalleryImage;
  onSave: (change: { label?: string | null; caption?: string | null }) => void;
}) {
  const [label, setLabel] = useState(image.label ?? "");
  const [caption, setCaption] = useState(image.caption ?? "");
  return (
    <div className="space-y-2">
      <Input
        aria-label="Image label"
        placeholder="Label, e.g. Clone Wars"
        maxLength={60}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => {
          if (label.trim() !== (image.label ?? "")) {
            onSave({ label: label.trim() || null });
          }
        }}
      />
      <Textarea
        aria-label="Image caption"
        placeholder="Caption"
        maxLength={1000}
        rows={2}
        value={caption}
        onChange={(e) => setCaption(e.target.value)}
        onBlur={() => {
          if (caption.trim() !== (image.caption ?? "")) {
            onSave({ caption: caption.trim() || null });
          }
        }}
      />
    </div>
  );
}
