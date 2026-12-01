/*
 * Public profiles and world credits. A profile is the one public identity an
 * account controls; the Google name, email, and picture on the account are
 * private and never appear in these shapes.
 */

export type ProfileAvatarStyle = "NONE" | "INITIALS";

export interface ProfileLink {
  label: string;
  /** Always an http or https URL. */
  url: string;
}

/**
 * How a profile's avatar renders. A discriminated union so an uploaded image
 * can be added as another kind without changing the existing ones.
 */
export type PublicAvatar =
  { kind: "none" } | { kind: "initials"; initials: string };

/** GET/PUT /me/profile: the signed-in user's own profile. */
export interface MyProfile {
  /** Lowercase; null until the user picks one. */
  handle: string | null;
  displayName: string | null;
  bio: string | null;
  links: ProfileLink[];
  avatarStyle: ProfileAvatarStyle;
  /** Public endpoints serve the profile only while this is true. */
  published: boolean;
}

export interface UpdateMyProfileRequest {
  handle: string | null;
  displayName: string | null;
  bio: string | null;
  links: ProfileLink[];
  avatarStyle: ProfileAvatarStyle;
  published: boolean;
}

export interface PublicProfileWorld {
  name: string;
  slug: string;
  description: string | null;
}

/** GET /creators/:handle. Lists only public worlds that credit this profile. */
export interface PublicProfile {
  handle: string;
  displayName: string;
  bio: string | null;
  links: ProfileLink[];
  avatar: PublicAvatar;
  worlds: PublicProfileWorld[];
}

export type WorldCreditKind = "NONE" | "PROFILE" | "CUSTOM";

/** GET/PUT /projects/:slug/credit: the owner's credit setting. */
export interface WorldCreditSetting {
  kind: WorldCreditKind;
  /** Set only when kind is CUSTOM. */
  name: string | null;
  url: string | null;
}

/**
 * The credit a public world shows. Null when the world has no credit, or when
 * it credits a profile that is not published.
 */
export type WorldCredit =
  | {
      kind: "profile";
      handle: string;
      name: string;
      avatar: PublicAvatar;
    }
  | { kind: "custom"; name: string; url: string | null }
  | null;

/** An entry in the public worlds directory, GET /worlds. */
export interface PublicWorldListItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  credit: WorldCredit;
}
