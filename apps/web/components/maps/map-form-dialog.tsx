"use client";

import { useId, useState } from "react";
import type { MapPlace, MapSummary } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { api, ApiError } from "@/lib/api";
import { ACCEPTED_IMAGE_TYPES, uploadImage } from "@/lib/images";
import { useDialogCloseGuard } from "@/lib/unsaved-changes";

/**
 * Creates a map, or edits one when `map` is given: its name, its image, and
 * the place it shows. A new image is uploaded when the form is saved. The
 * form starts from `map` on mount, so give the dialog a new `key` for each
 * open.
 */
export function MapFormDialog({
  open,
  onOpenChange,
  projectSlug,
  locations,
  map,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectSlug: string;
  /** The world's locations, for the place the map shows. */
  locations: MapPlace[];
  map?: MapSummary;
  onSaved: (map: MapSummary) => void;
}) {
  const id = useId();
  const [name, setName] = useState(map?.name ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [locationSlug, setLocationSlug] = useState(map?.location?.slug ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty =
    name !== (map?.name ?? "") ||
    file !== null ||
    locationSlug !== (map?.location?.slug ?? "");
  const guardedOpenChange = useDialogCloseGuard(open, dirty, onOpenChange);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Give the map a name.");
      return;
    }
    if (!map && !file) {
      setError("Choose an image for the map.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const imageId = file
        ? (await uploadImage(projectSlug, file)).id
        : undefined;
      const saved = await api<MapSummary>(
        map
          ? `/projects/${projectSlug}/maps/${encodeURIComponent(map.slug)}`
          : `/projects/${projectSlug}/maps`,
        {
          method: map ? "PATCH" : "POST",
          body: JSON.stringify({
            name: name.trim(),
            ...(imageId && { imageId }),
            locationSlug: locationSlug || (map ? null : undefined),
          }),
        },
      );
      onSaved(saved);
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? `Couldn't save the map: ${err.message}`
          : "Couldn't save the map. Check your connection and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={guardedOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{map ? "Edit map" : "New map"}</DialogTitle>
            <DialogDescription>
              Upload a picture of your world, a city, or a dungeon, then pin
              locations on it. Events and scenes set at pinned locations show on
              the map over time.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor={`${id}-name`}>Name</Label>
              <Input
                id={`${id}-name`}
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
                placeholder="The Known World"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-image`}>
                {map ? "Replace the image" : "Image"}
              </Label>
              <Input
                id={`${id}-image`}
                type="file"
                accept={ACCEPTED_IMAGE_TYPES.join(",")}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <p className="text-xs text-muted-foreground">
                PNG, JPEG, WebP, or GIF, at most 8 MB.
                {map && " Pins keep their place on the new image."}
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-place`}>
                Place it shows{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
              </Label>
              <Combobox
                id={`${id}-place`}
                options={locations.map((place) => ({
                  value: place.slug,
                  label: place.name,
                }))}
                value={locationSlug}
                onValueChange={setLocationSlug}
                placeholder="Choose a location..."
                searchPlaceholder="Search locations..."
              />
              <p className="text-xs text-muted-foreground">
                Pins of this place on other maps open this map.
              </p>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="mt-4">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : map ? "Save" : "Create map"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
