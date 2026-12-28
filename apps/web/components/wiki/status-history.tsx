import Link from "next/link";
import type { WikiEntityStatusChange } from "@loreum/types";
import { eventDateText } from "@/lib/timeline-dates";

/**
 * An entity's statuses over time for the infobox, such as "Alive 41 BBY →
 * Deceased 4 ABY". Each date links to its event on the world's timeline; a
 * change whose event was deleted shows the date it kept, without a link.
 */
export function StatusHistory({
  worldSlug,
  statuses,
}: {
  worldSlug: string;
  statuses: WikiEntityStatusChange[];
}) {
  return (
    <span>
      {statuses.map((change, index) => (
        <span key={change.id}>
          {index > 0 && (
            <span aria-label="then" className="text-muted-foreground">
              {" → "}
            </span>
          )}
          <span className="whitespace-nowrap">
            {change.status}
            {change.eventDate &&
              (change.eventId ? (
                <>
                  {" "}
                  <Link
                    href={`/worlds/${worldSlug}/timeline#event-${change.eventId}`}
                    title={change.eventName ?? undefined}
                    className="text-muted-foreground underline decoration-signal/60 underline-offset-2 hover:decoration-signal"
                  >
                    {eventDateText(change)}
                  </Link>
                </>
              ) : (
                <span className="text-muted-foreground">
                  {" "}
                  {eventDateText(change)}
                </span>
              ))}
          </span>
        </span>
      ))}
    </span>
  );
}
