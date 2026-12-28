"use client";

import { useState } from "react";
import Link from "next/link";
import type { WorldImport } from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { isUndone } from "@/lib/imports";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { WarningList } from "./warning-list";

const counted = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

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
  /** Records that an undo of the import can't reach. */
  const outOfReach = parts
    .filter(({ undo }) => undo === "expired" || undo === "beyond")
    .reduce((total, { records }) => total + records, 0);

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
      <ConfirmDeleteDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Undo this import?"
        description={[
          "What it created is deleted, and what it updated goes back to how it was. The world itself stays. This can't be taken back.",
          outOfReach > 0 &&
            `The world's history doesn't hold all of this import, so ${counted(outOfReach, "record")} ${outOfReach === 1 ? "stays" : "stay"} as ${outOfReach === 1 ? "it is" : "they are"}.`,
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel="Undo"
        pendingLabel="Starting..."
        onConfirm={onUndo}
      />
    </section>
  );
}
