import type {
  MyProfile,
  ProfileAvatarStyle,
  PublicAvatar,
  WorldCredit,
  WorldCreditKind,
} from "@loreum/types";

export const CREDIT_LABELS: Record<WorldCreditKind, string> = {
  NONE: "No credit",
  PROFILE: "My public profile",
  CUSTOM: "A custom name",
};

/** Public profile page for a handle. */
export function creatorPath(handle: string): string {
  return `/creators/${encodeURIComponent(handle)}`;
}

/** Up to two initials from a display name, e.g. "Ada Lovelace" -> "AL". */
export function initialsFor(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toUpperCase() ?? "")
    .join("");
}

export function avatarFor(
  style: ProfileAvatarStyle,
  displayName: string,
  imageUrl: string | null,
): PublicAvatar {
  switch (style) {
    case "INITIALS":
      return { kind: "initials", initials: initialsFor(displayName) };
    case "IMAGE":
      return imageUrl ? { kind: "image", url: imageUrl } : { kind: "none" };
    case "NONE":
      return { kind: "none" };
  }
}

/** How the handle field reads as typed: no leading @, lowercase, trimmed. */
export function normalizeHandleInput(value: string): string {
  return value.trim().replace(/^@/, "").toLowerCase();
}

/**
 * The byline a world would show if it credited this profile draft, for the
 * account page preview. Null until the draft has a name and a handle.
 */
export function profileCreditPreview(
  draft: Pick<
    MyProfile,
    "handle" | "displayName" | "avatarStyle" | "avatarImageUrl"
  >,
): WorldCredit {
  const name = draft.displayName?.trim();
  const handle = draft.handle ? normalizeHandleInput(draft.handle) : "";
  if (!name || !handle) return null;
  return {
    kind: "profile",
    handle,
    name,
    avatar: avatarFor(draft.avatarStyle, name, draft.avatarImageUrl),
  };
}

/**
 * The API reports link errors under their array path ("links.0.Add a label");
 * this names the link the way the form does ("Link 1: Add a label").
 */
export function readableProfileError(message: string): string {
  return message.replace(
    /\blinks\.(\d+)\./g,
    (_, index: string) => `Link ${Number(index) + 1}: `,
  );
}
