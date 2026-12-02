import Link from "next/link";
import type { PublicAvatar, WorldCredit } from "@loreum/types";
import { Avatar, AvatarFallback, AvatarImage } from "@loreum/ui/avatar";
import { cn } from "@/lib/utils";
import { creatorPath } from "@/lib/profile";
import { responsiveImage } from "@/lib/images";

export function ProfileAvatar({
  avatar,
  size = "default",
  className,
}: {
  avatar: PublicAvatar;
  size?: "default" | "sm" | "lg";
  className?: string;
}) {
  if (avatar.kind === "none") return null;
  return (
    <Avatar size={size} className={className}>
      {avatar.kind === "image" ? (
        // A plain <img> (no optimiser): the browser sends the owner's session,
        // so an unpublished avatar still previews on the account page. The
        // image is cropped to a square by object-cover. 3.5rem is the largest
        // avatar drawn (the creator page).
        <AvatarImage {...responsiveImage(avatar.url, 160, "3.5rem")} alt="" />
      ) : (
        <AvatarFallback className="font-medium">
          {avatar.initials}
        </AvatarFallback>
      )}
    </Avatar>
  );
}

/**
 * "By <name>" for a public world. A profile credit links to the profile page;
 * a custom credit links to its URL when it has one. Renders nothing for an
 * uncredited world.
 */
export function WorldByline({
  credit,
  className,
}: {
  credit: WorldCredit;
  className?: string;
}) {
  if (!credit) return null;

  const nameClass =
    "font-medium text-foreground underline-offset-4 hover:underline hover:decoration-signal";

  return (
    <p
      data-world-byline
      className={cn(
        "relative z-10 flex items-center gap-2 text-sm text-muted-foreground",
        className,
      )}
    >
      {credit.kind === "profile" && (
        <ProfileAvatar avatar={credit.avatar} size="sm" />
      )}
      <span>
        By{" "}
        {credit.kind === "profile" ? (
          <Link href={creatorPath(credit.handle)} className={nameClass}>
            {credit.name}
          </Link>
        ) : credit.url ? (
          <a
            href={credit.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className={nameClass}
          >
            {credit.name}
          </a>
        ) : (
          <span className="font-medium text-foreground">{credit.name}</span>
        )}
      </span>
    </p>
  );
}
