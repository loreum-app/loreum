/*
 * Public profiles and world credits. A profile is the one public identity an
 * account controls; the Google name, email, and picture on the account are
 * private and never appear in these shapes.
 */

export type ProfileAvatarStyle = "NONE" | "INITIALS" | "IMAGE";

export interface ProfileLink {
  label: string;
  /** Always an http or https URL. */
  url: string;
}

/**
 * How a profile's avatar renders. An image URL is built from the API's
 * current address when the response is made; it is never stored.
 */
export type PublicAvatar =
  | { kind: "none" }
  | { kind: "initials"; initials: string }
  | { kind: "image"; url: string };

/** GET/PUT /me/profile: the signed-in user's own profile. */
export interface MyProfile {
  /** Lowercase; null until the user picks one. */
  handle: string | null;
  displayName: string | null;
  bio: string | null;
  links: ProfileLink[];
  avatarStyle: ProfileAvatarStyle;
  /** An account image (see POST /me/images); set only when avatarStyle is IMAGE. */
  avatarImageId: string | null;
  /** URL of avatarImageId. Before the profile is published only you can load it. */
  avatarImageUrl: string | null;
  /** Public endpoints serve the profile only while this is true. */
  published: boolean;
}

export interface UpdateMyProfileRequest {
  handle: string | null;
  displayName: string | null;
  bio: string | null;
  links: ProfileLink[];
  avatarStyle: ProfileAvatarStyle;
  /** Required when avatarStyle is IMAGE and ignored otherwise. */
  avatarImageId: string | null;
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
  /** Entities in the world: characters, locations, organizations, items. */
  recordCount: number;
  /** ISO time of the world's latest change, or of its own settings if later. */
  updatedAt: string;
}

/**
 * Orders of the public worlds directory. `active` ranks by changes in the
 * last 7 days, the history every plan keeps.
 */
export type PublicWorldSort =
  "updated" | "active" | "newest" | "records" | "name";

/** A page of the public worlds directory, GET /worlds. */
export interface PublicWorldPage {
  worlds: PublicWorldListItem[];
  /** Offset of the next page, or null when this page is the last. */
  nextOffset: number | null;
}
