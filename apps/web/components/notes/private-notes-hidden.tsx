import { EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Stands in for a player's private notes while an author views the world as
 * them. It shows whether or not the player has any, since the API doesn't
 * tell the author.
 */
export function PrivateNotesHidden({
  playerName,
  className,
}: {
  playerName: string;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 text-sm text-muted-foreground",
        className,
      )}
    >
      <EyeOff aria-hidden className="mt-0.5 size-4 shrink-0" />
      Private notes are hidden. Only {playerName} can see whether they have any.
    </p>
  );
}
