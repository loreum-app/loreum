import type { RevealAudience, TimelineEvent } from "@loreum/types";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import {
  revealedByDeletion,
  type EventDeletionCheck,
} from "@/lib/event-deletion";

/**
 * Asks before deleting a timeline event, and names what players or the public
 * would start to see. Deleting waits until that is loaded; when it can't be,
 * the dialog says so and leaves the choice to the writer.
 */
export function DeleteEventDialog({
  open,
  onOpenChange,
  event,
  check,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  event: Pick<TimelineEvent, "name">;
  check: EventDeletionCheck;
  onConfirm: () => Promise<void>;
}) {
  return (
    <ConfirmDeleteDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete "${event.name}"?`}
      description="This removes the event from the timeline. You can restore it from the world's history."
      confirmLabel={check === "failed" ? "Delete anyway" : undefined}
      confirmDisabled={check === "loading"}
      onConfirm={onConfirm}
    >
      <DeletionEffects check={check} />
    </ConfirmDeleteDialog>
  );
}

/** Who would see a group of records, as the dialog names them. */
const AUDIENCES: [RevealAudience, string][] = [
  ["both", "Players and readers of your public wiki"],
  ["players", "Players"],
  ["public", "Readers of your public wiki"],
];

function DeletionEffects({ check }: { check: EventDeletionCheck }) {
  if (check === "loading") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Checking what this would show players and wiki readers...
      </p>
    );
  }
  if (check === "failed") {
    return (
      <p role="alert" className="text-sm text-destructive">
        Loreum couldn&apos;t check what this would show players and wiki
        readers. If the event is secret or after your story cutoff, deleting it
        may show them what it hides.
      </p>
    );
  }
  const revealed = revealedByDeletion(check);
  if (!revealed.length) return null;
  return (
    <div className="max-h-64 space-y-3 overflow-y-auto text-sm">
      {AUDIENCES.map(([audience, who]) => {
        const records = revealed.filter(({ seenBy }) => seenBy === audience);
        if (!records.length) return null;
        return (
          <div key={audience} className="space-y-1">
            <p>{who} will start to see:</p>
            <ul aria-label={who} className="list-disc space-y-1 pl-5">
              {records.map(({ id, text }) => (
                <li key={id}>{text}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
