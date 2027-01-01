"use client";

import type { CalendarReview, CalendarReviewRecord } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@loreum/ui/dialog";
import { audienceLabel } from "@/lib/members";
import { useProject } from "@/lib/project-context";

const KINDS: Partial<Record<CalendarReviewRecord["kind"], string>> = {
  entity: "Page",
  era: "Era",
  event: "Event",
  lore: "Lore article",
  name: "Other name",
  plotPoint: "Plot point",
  quest: "Quest",
  region: "Map region",
  relationship: "Relationship",
  scene: "Scene",
  status: "Status",
};

/** The same record can lose both of its dates, so an item's place is its key. */
function Named({ record }: { record: CalendarReviewRecord }) {
  const kind = KINDS[record.kind];
  return (
    <span>
      {kind && <span className="text-muted-foreground">{kind}: </span>}
      <span className="font-medium">{record.label || "Untitled"}</span>
    </span>
  );
}

function ReviewList<T>({
  title,
  total,
  items,
  children,
}: {
  title: string;
  total: number;
  items: T[];
  children: (item: T) => React.ReactNode;
}) {
  if (total === 0) return null;
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      <ul className="divide-y rounded-md border text-sm">
        {items.map((item, index) => (
          <li key={index} className="px-3 py-2">
            {children(item)}
          </li>
        ))}
        {total > items.length && (
          <li className="px-3 py-2 text-muted-foreground">
            And {total - items.length} more
          </li>
        )}
      </ul>
    </section>
  );
}

const count = (total: number, one: string, many: string) =>
  `${total} ${total === 1 ? one : many}`;

/** Whether a review holds dates that the author has to change first. */
export function isRefused(review: CalendarReview): boolean {
  return review.endsBeforeStart.total > 0 || review.overlaps.total > 0;
}

/** Whether a review holds anything for the author to read before saving. */
export function needsReading(review: CalendarReview): boolean {
  return (
    review.digest !== null || review.plainDates.total > 0 || isRefused(review)
  );
}

/**
 * What a new calendar does to the world, in words, for the author to accept.
 * A change that turns a period around, or makes two memberships overlap, can
 * only be closed.
 */
export function CalendarReviewDialog({
  review,
  isRemoval,
  saving,
  error,
  onConfirm,
  onClose,
}: {
  /** Null while the dialog is closed. */
  review: CalendarReview | null;
  /** The world's calendar is being removed. */
  isRemoval: boolean;
  saving: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={review !== null} onOpenChange={(open) => !open && onClose()}>
      {review && (
        <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {isRefused(review)
                ? "Some dates need changing first"
                : isRemoval
                  ? "Remove this calendar?"
                  : "Check what changes"}
            </DialogTitle>
            <DialogDescription>
              {isRefused(review)
                ? "The calendar isn't saved. Change these dates, and then save it again."
                : isRemoval
                  ? "Dates turn into plain year numbers, so a day halfway through the year 1182 becomes 1182.5. Undo in the world's history brings the calendar and its dates back."
                  : "Nothing is saved yet. Undo in the world's history puts all of this back."}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto">
            {isRefused(review) ? (
              <RefusedLists review={review} />
            ) : (
              <ChangeLists review={review} />
            )}
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              {isRefused(review) ? "Close" : "Cancel"}
            </Button>
            {!isRefused(review) && (
              <Button
                variant={isRemoval ? "destructive" : "default"}
                disabled={saving}
                onClick={onConfirm}
              >
                {saving
                  ? "Saving..."
                  : isRemoval
                    ? "Remove calendar"
                    : "Save calendar"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

function RefusedLists({ review }: { review: CalendarReview }) {
  const { endsBeforeStart, overlaps } = review;
  return (
    <>
      <ReviewList
        {...endsBeforeStart}
        title={`${count(endsBeforeStart.total, "period", "periods")} would end before ${endsBeforeStart.total === 1 ? "it starts" : "they start"}`}
      >
        {({ record }) => <Named record={record} />}
      </ReviewList>
      <ReviewList
        {...overlaps}
        title="Memberships of one character in one organization would overlap"
      >
        {({ record, other }) => (
          <>
            <Named record={record} />
            <br />
            <Named record={other} />
          </>
        )}
      </ReviewList>
    </>
  );
}

const READER_LISTS = [
  { audience: "public", change: "shown" },
  { audience: "players", change: "shown" },
  { audience: "public", change: "hidden" },
  { audience: "players", change: "hidden" },
] as const;

function ChangeLists({ review }: { review: CalendarReview }) {
  const { dates, readers, plainDates } = review;
  const { project } = useProject();
  const readerNames = {
    public: "Readers of the public wiki",
    players: `Your ${audienceLabel(project.kind)}`,
  };
  const unnamed = readers.total - readers.items.length;
  return (
    <>
      <ReviewList
        {...dates}
        title={`${count(dates.total, "date changes", "dates change")}`}
      >
        {({ record, before, after }) => (
          <>
            <Named record={record} />
            <span className="block">
              <span className="text-muted-foreground line-through">
                {before}
              </span>{" "}
              <span aria-hidden>→</span>
              <span className="sr-only">becomes</span> {after}
            </span>
          </>
        )}
      </ReviewList>
      {READER_LISTS.map(({ audience, change }) => {
        const sees = change === "shown" ? "start to see" : "no longer see";
        const title = `${readerNames[audience]} will ${sees}`;
        const items = readers.items.filter(
          (item) => item.audience === audience && item.change === change,
        );
        return (
          <ReviewList
            key={title}
            title={title}
            total={items.length}
            items={items}
          >
            {({ record, part }) =>
              part === "end" ? (
                <>
                  When this ends: <Named record={record} />
                </>
              ) : (
                <Named record={record} />
              )
            }
          </ReviewList>
        );
      })}
      {unnamed > 0 && (
        <p className="text-sm">
          {count(unnamed, "more change", "more changes")} to what readers see.
        </p>
      )}
      <ReviewList
        {...plainDates}
        title={`${count(plainDates.total, "event is", "events are")} at a plain number, which will count as a year`}
      >
        {({ record, date }) => (
          <>
            <Named record={record} />
            <span className="block text-muted-foreground">{date}</span>
          </>
        )}
      </ReviewList>
    </>
  );
}
