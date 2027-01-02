import { Lock } from "lucide-react";

/** At the top of a read-only world's workspace, for everyone but its owner. */
export function ReadOnlySharedWorldBanner({
  ownerName,
}: {
  ownerName: string;
}) {
  return (
    <div
      role="status"
      className="flex items-start gap-2 border-b bg-muted/60 px-4 py-2 text-sm"
    >
      <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <p>
        You can read this world but not change it, because {ownerName}&apos;s
        plan covers fewer worlds than they have.
      </p>
    </div>
  );
}
