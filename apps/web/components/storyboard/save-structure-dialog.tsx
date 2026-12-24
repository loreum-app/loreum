"use client";

import { useRef, useState } from "react";
import { PLOT_STRUCTURE_LIMITS, type PlotStructure } from "@loreum/types";
import { Button } from "@loreum/ui/button";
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
import { savePlotlineAsStructure } from "@/lib/plotlines/structures";
import { failureMessage } from "@/lib/quests/api";

const SUFFIX = " structure";

/** Names a new structure made from a plotline. Mount it while it is open. */
export function SaveStructureDialog({
  projectSlug,
  plotline,
  onClose,
  onSaved,
}: {
  projectSlug: string;
  plotline: { name: string; slug: string };
  onClose: () => void;
  onSaved: (structure: PlotStructure) => void;
}) {
  const [name, setName] = useState(
    () =>
      plotline.name.slice(0, PLOT_STRUCTURE_LIMITS.name - SUFFIX.length) +
      SUFFIX,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      onSaved(
        await savePlotlineAsStructure(projectSlug, {
          name: name.trim(),
          plotlineSlug: plotline.slug,
        }),
      );
    } catch (err) {
      setError(failureMessage(err, "save the structure"));
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        initialFocus={() => {
          nameInput.current?.select();
          return nameInput.current;
        }}
      >
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Save as a structure</DialogTitle>
            <DialogDescription>
              Keeps the order, beat names, guidance, and usual positions. What
              happens in this story stays behind.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 space-y-2">
            <Label htmlFor="structure-name">Name</Label>
            <Input
              ref={nameInput}
              id="structure-name"
              value={name}
              maxLength={PLOT_STRUCTURE_LIMITS.name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving ? "Saving..." : "Save structure"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
