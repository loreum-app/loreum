"use client";

import { useId, useState } from "react";
import { IMPORT_LIMITS, type WorldImport, type WorldKind } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { api, ApiError } from "@/lib/api";
import { formatBytes } from "@/lib/images";
import { IMPORT_FILE_TYPES } from "@/lib/imports";

export interface ImportWorld {
  slug: string;
  name: string;
  kind: WorldKind;
}

/** The choice of a world that doesn't exist yet. */
export const NEW_WORLD = "";

const KINDS_OF_FILES = [
  {
    title: "Spreadsheets",
    files: ".csv or .xlsx",
    text: "Each row becomes a record. The first row holds the headings.",
  },
  {
    title: "Markdown notes",
    files: ".zip of the folder, or .md files",
    text: "Loreum also imports folders, properties, tags, links, and pictures. You can upload an Obsidian vault.",
  },
  {
    title: "World Anvil",
    files: ".zip or .json from World Anvil",
    text: "World Anvil doesn't document its export format, so check the result carefully.",
  },
];

export function UploadForm({
  worlds,
  world,
  onWorldChange,
  onUploaded,
}: {
  worlds: readonly ImportWorld[];
  /** The slug of the chosen world, or NEW_WORLD. */
  world: string;
  onWorldChange: (world: string) => void;
  onUploaded: (made: WorldImport) => void;
}) {
  const id = useId();
  const [files, setFiles] = useState<File[]>([]);
  const [name, setName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bytes = files.reduce((total, { size }) => total + size, 0);
  const tooMuch =
    bytes > IMPORT_LIMITS.bytes
      ? `These files are ${formatBytes(bytes)} in total. One import can be up to ${formatBytes(IMPORT_LIMITS.bytes)}, so split the files into smaller imports.`
      : files.length > IMPORT_LIMITS.files
        ? `One import can have up to ${IMPORT_LIMITS.files} files. Put them in a .zip file and upload that.`
        : null;
  const ready =
    files.length > 0 && !tooMuch && (world !== NEW_WORLD || name.trim() !== "");

  const upload = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || uploading) return;
    const form = new FormData();
    // The API reads the fields before the files.
    if (world === NEW_WORLD) form.append("worldName", name.trim());
    else form.append("projectSlug", world);
    for (const file of files) form.append("files", file);
    setUploading(true);
    setError(null);
    try {
      onUploaded(
        await api<WorldImport>("/me/imports", { method: "POST", body: form }),
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't upload the files. Check your connection and try again.",
      );
      setUploading(false);
    }
  };

  return (
    <form onSubmit={upload} className="mt-8 space-y-6">
      <div className="space-y-2">
        <Label htmlFor={`${id}-files`}>Files</Label>
        <Input
          id={`${id}-files`}
          type="file"
          multiple
          accept={IMPORT_FILE_TYPES}
          onChange={(e) => setFiles([...(e.target.files ?? [])])}
          disabled={uploading}
        />
        <ul className="grid gap-3 pt-2 sm:grid-cols-3">
          {KINDS_OF_FILES.map((kind) => (
            <li key={kind.title} className="rounded-lg border bg-card p-4">
              <p className="text-sm font-medium">{kind.title}</p>
              <p className="text-xs text-muted-foreground">{kind.files}</p>
              <p className="mt-2 text-xs text-muted-foreground">{kind.text}</p>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${id}-world`}>Import into</Label>
        <Combobox
          id={`${id}-world`}
          options={[
            { value: NEW_WORLD, label: "A new world" },
            ...worlds.map(({ slug, name }) => ({ value: slug, label: name })),
          ]}
          value={world}
          onValueChange={onWorldChange}
          clearable={false}
          searchPlaceholder="Search your worlds..."
          disabled={uploading}
          className="w-full"
        />
      </div>
      {world === NEW_WORLD && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-name`}>Name of the new world</Label>
          <Input
            id={`${id}-name`}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            disabled={uploading}
          />
          <p className="text-xs text-muted-foreground">
            Loreum creates the world when you press Import on the next page. The
            new world is private.
          </p>
        </div>
      )}

      {(tooMuch ?? error) && (
        <p role="alert" className="text-sm text-destructive">
          {tooMuch ?? error}
        </p>
      )}
      <Button type="submit" disabled={!ready || uploading}>
        {uploading ? "Uploading..." : "Upload and check"}
      </Button>
    </form>
  );
}
