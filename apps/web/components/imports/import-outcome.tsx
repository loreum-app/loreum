"use client";

import { useState } from "react";
import Link from "next/link";
import type { WorldImport } from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { isUndone } from "@/lib/imports";
import { counted, UndoImportDialog } from "./undo-import-dialog";
import { WarningList } from "./warning-list";

/** What an import saved so far, with a way to take it back. */
export function ImportOutcome({
  data,
  onUndo,
}: {
  data: WorldImport;
  /** Starts the undo; rejects with the reason when it can't. */
  onUndo: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const { world } = data;
  const { created, updated, pictures, parts, warnings, moreWarnings } =
    data.result!;
  const done = data.state === "DONE";
  const undone = isUndone(data);
  const canUndo = done && parts.some(({ undo }) => undo === "possible");

  return (
    <section
      aria-labelledby="import-outcome"
      className="mt-8 rounded-lg border bg-card p-5"
    >
      <h2 id="import-outcome" className="text-lg">
        {undone
          ? "The import was undone"
          : done
            ? "The import is saved"
            : "Part of the import is saved"}
      </h2>
      {!undone && (
        <p className="mt-1 text-sm text-muted-foreground">
          {[
            created && `${counted(created, "record")} created`,
            updated && `${counted(updated, "record")} updated`,
            pictures && `${counted(pictures, "picture")} added`,
          ]
            .filter(Boolean)
            .join(", ") || "Every record of it was undone"}
          . {!done && data.state === "READY" && "Save again to add the rest. "}
          {parts.length > 1 &&
            `It was saved in ${parts.length} parts, and the world's history lists every change in them.`}
        </p>
      )}
      {world && (
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href={`/projects/${world.slug}`} className={buttonVariants()}>
            Open {world.name}
          </Link>
          <Link
            href={`/projects/${world.slug}/history`}
            className={buttonVariants({ variant: "outline" })}
          >
            History
          </Link>
          {canUndo && (
            <Button variant="outline" onClick={() => setConfirming(true)}>
              Undo this import
            </Button>
          )}
        </div>
      )}
      <WarningList
        title="Notes from saving"
        warnings={warnings}
        more={moreWarnings}
      />
      <UndoImportDialog
        open={confirming}
        onOpenChange={setConfirming}
        parts={parts}
        onUndo={onUndo}
      />
    </section>
  );
}
