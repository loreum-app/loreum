import type { QuestEntityRef } from "@loreum/types";
import { cropStyle } from "@/lib/image-crop";
import { responsiveImage } from "@/lib/images";
import { initialsFor } from "@/lib/profile";
import { cn } from "@/lib/utils";

/**
 * Who speaks: the character's profile image in a circle, or their initials.
 * Decorative, since the name is written beside it or read out with the line.
 */
export function SpeakerAvatar({
  speaker,
  className,
}: {
  speaker: QuestEntityRef | null;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary text-xs font-semibold text-secondary-foreground ring-1 ring-border",
        className,
      )}
    >
      {speaker?.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- the API serves stored sizes; see responsiveImage
        <img
          {...responsiveImage(speaker.imageUrl, 160, "32px")}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          style={cropStyle(speaker.imageCrop)}
        />
      ) : (
        speaker && initialsFor(speaker.name)
      )}
    </span>
  );
}
