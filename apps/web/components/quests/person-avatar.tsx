import type { QuestEntityRef } from "@loreum/types";
import { cropStyle } from "@/lib/image-crop";
import { responsiveImage } from "@/lib/images";
import { initialsFor } from "@/lib/profile";
import { cn } from "@/lib/utils";

const TINTS = [1, 2, 3, 4, 5].map((n) => `var(--chart-${n})`);

/** The same tint for a person everywhere, chosen by their id. */
function tintOf(id: string): string {
  const sum = Array.from(id).reduce((n, c) => n + c.charCodeAt(0), 0);
  return TINTS[sum % TINTS.length]!;
}

/**
 * A character's round picture, or their initials when they have none; an
 * empty circle for nobody. Decorative, since the name is written beside it.
 */
export function PersonAvatar({
  person,
  className,
}: {
  person: QuestEntityRef | null;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-secondary text-[10px] font-semibold text-foreground",
        className,
      )}
      style={
        person
          ? {
              background: `color-mix(in oklab, ${tintOf(person.id)} 30%, var(--card))`,
            }
          : undefined
      }
    >
      {person?.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage
        <img
          {...responsiveImage(person.imageUrl, 160, "32px")}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="absolute inset-0 size-full object-cover"
          style={cropStyle(person.imageCrop)}
        />
      ) : (
        person && initialsFor(person.name)
      )}
    </span>
  );
}

/** People by picture and name, on one line. */
export function People({ people }: { people: QuestEntityRef[] }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      {people.map((person) => (
        <span key={person.id} className="flex min-w-0 items-center gap-2">
          <PersonAvatar person={person} />
          <span className="truncate">{person.name}</span>
        </span>
      ))}
    </span>
  );
}
