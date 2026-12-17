"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import type {
  MyProfile,
  ProfileAvatarStyle,
  ProfileLink,
  UpdateMyProfileRequest,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@loreum/ui/input-group";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { Textarea } from "@loreum/ui/textarea";
import { ImageUp, Plus, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  clearDraft,
  draftKey,
  restoreDraft,
  sameValues,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { ACCEPTED_IMAGE_TYPES, uploadAccountImage } from "@/lib/images";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import {
  creatorPath,
  initialsFor,
  normalizeHandleInput,
  profileCreditPreview,
  readableProfileError,
} from "@/lib/profile";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { SignalPanel } from "@/components/signal-panel";
import { ProfileAvatar, WorldByline } from "@/components/world-byline";

const MAX_LINKS = 5;

const AVATAR_OPTIONS: { value: ProfileAvatarStyle; label: string }[] = [
  { value: "NONE", label: "No avatar" },
  { value: "INITIALS", label: "Initials" },
  { value: "IMAGE", label: "Image" },
];

interface Draft {
  handle: string;
  displayName: string;
  bio: string;
  links: ProfileLink[];
  avatarStyle: ProfileAvatarStyle;
  /** The uploaded image, kept while another style is chosen so it can be picked again. */
  avatarImageId: string | null;
  avatarImageUrl: string | null;
  published: boolean;
}

function toDraft(profile: MyProfile): Draft {
  return {
    handle: profile.handle ?? "",
    displayName: profile.displayName ?? "",
    bio: profile.bio ?? "",
    links: profile.links,
    avatarStyle: profile.avatarStyle,
    avatarImageId: profile.avatarImageId,
    avatarImageUrl: profile.avatarImageUrl,
    published: profile.published,
  };
}

function toRequest(draft: Draft): UpdateMyProfileRequest {
  return {
    handle: normalizeHandleInput(draft.handle) || null,
    displayName: draft.displayName.trim() || null,
    bio: draft.bio.trim() || null,
    // A row left completely blank is dropped rather than rejected.
    links: draft.links.filter((link) => link.label.trim() || link.url.trim()),
    avatarStyle: draft.avatarStyle,
    avatarImageId: draft.avatarStyle === "IMAGE" ? draft.avatarImageId : null,
    published: draft.published,
  };
}

/** Whether the draft saves as `saved` already is. */
function sameProfile(draft: Draft, saved: Draft): boolean {
  return sameValues(toRequest(draft), toRequest(saved));
}

const rowClass = "space-y-2 px-6 py-4";

/**
 * The account's public profile: the only identity shown on public pages.
 * Editing it never touches the name, email, or picture the sign-in
 * provider gave.
 */
export function PublicProfilePanel({
  userId,
  profile: saved,
  onSaved,
}: {
  /** The signed-in user, whose unsaved profile edits are kept as a draft. */
  userId: string;
  profile: MyProfile;
  onSaved: (profile: MyProfile) => void;
}) {
  const storageKey = draftKey(userId, "public-profile");
  const [restored] = useState(() => {
    const draft = restoreDraft(storageKey, toDraft(saved), sameProfile);
    return draft && AVATAR_OPTIONS.some((o) => o.value === draft.avatarStyle)
      ? draft
      : undefined;
  });
  const [draft, setDraft] = useState<Draft>(() => restored ?? toDraft(saved));
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // The upload is stored on the account right away; the profile uses it once
  // saved. An upload that is never saved is removed by the image sweep.
  const handleAvatarFile = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const image = await uploadAccountImage(file);
      setDraft((current) => ({
        ...current,
        avatarStyle: "IMAGE",
        avatarImageId: image.id,
        avatarImageUrl: image.url,
      }));
      setJustSaved(false);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't upload the image.",
      );
    } finally {
      setUploading(false);
    }
  };

  const update = (patch: Partial<Draft>) => {
    setDraft({ ...draft, ...patch });
    setJustSaved(false);
  };
  const updateLink = (index: number, patch: Partial<ProfileLink>) =>
    update({
      links: draft.links.map((link, i) =>
        i === index ? { ...link, ...patch } : link,
      ),
    });

  const request = toRequest(draft);
  const dirty = !sameProfile(draft, toDraft(saved));
  useStoredDraft(storageKey, draft, dirty);
  const [showRestored] = useRestoredDraft(dirty, restored !== undefined);
  useUnsavedChangesGuard(dirty, () => {
    clearDraft(storageKey);
    setDraft(toDraft(saved));
  });
  const preview = profileCreditPreview({
    ...request,
    avatarImageUrl: draft.avatarImageUrl,
  });

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || !dirty) return;
    setSaving(true);
    setError(null);
    try {
      const profile = await api<MyProfile>("/me/profile", {
        method: "PUT",
        body: JSON.stringify(request),
      });
      clearDraft(storageKey);
      setDraft(toDraft(profile));
      setJustSaved(true);
      onSaved(profile);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError
          ? readableProfileError(err.message)
          : "Couldn't save your profile.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SignalPanel
      label="Public profile"
      meta={saved.published ? "Published" : "Not published"}
    >
      <form onSubmit={handleSave} className="divide-y">
        <p className="px-6 py-4 text-sm leading-relaxed text-muted-foreground">
          Public pages show this profile, never the name, email, or picture from
          the account you sign in with.
        </p>

        <div className={rowClass}>
          <Label htmlFor="profile-display-name">Display name</Label>
          <Input
            id="profile-display-name"
            value={draft.displayName}
            onChange={(e) => update({ displayName: e.target.value })}
            maxLength={60}
            autoComplete="off"
          />
        </div>

        <div className={rowClass}>
          <Label htmlFor="profile-handle">Handle</Label>
          <InputGroup>
            <InputGroupAddon>@</InputGroupAddon>
            <InputGroupInput
              id="profile-handle"
              value={draft.handle}
              onChange={(e) => update({ handle: e.target.value })}
              maxLength={31}
              autoComplete="off"
              spellCheck={false}
            />
          </InputGroup>
          {request.handle && (
            <p className="font-mono text-xs text-muted-foreground">
              loreum.app{creatorPath(request.handle)}
            </p>
          )}
        </div>

        <div className={rowClass}>
          <Label htmlFor="profile-bio">Bio</Label>
          <Textarea
            id="profile-bio"
            value={draft.bio}
            onChange={(e) => update({ bio: e.target.value })}
            maxLength={500}
          />
        </div>

        <div className={rowClass}>
          <p className="text-sm font-medium">Links</p>
          {draft.links.map((link, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                aria-label={`Link ${index + 1} label`}
                placeholder="Label"
                value={link.label}
                onChange={(e) => updateLink(index, { label: e.target.value })}
                maxLength={40}
                className="w-32 shrink-0"
              />
              <Input
                aria-label={`Link ${index + 1} URL`}
                placeholder="https://"
                type="url"
                value={link.url}
                onChange={(e) => updateLink(index, { url: e.target.value })}
                maxLength={300}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove link ${index + 1}`}
                onClick={() =>
                  update({ links: draft.links.filter((_, i) => i !== index) })
                }
              >
                <X className="size-4" />
              </Button>
            </div>
          ))}
          {draft.links.length < MAX_LINKS && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                update({ links: [...draft.links, { label: "", url: "" }] })
              }
            >
              <Plus className="size-4" />
              Add link
            </Button>
          )}
        </div>

        <div className={rowClass}>
          <Label htmlFor="profile-avatar">Avatar</Label>
          <div className="flex flex-wrap items-center gap-3">
            <ProfileAvatar
              avatar={
                draft.avatarStyle === "IMAGE" && draft.avatarImageUrl
                  ? { kind: "image", url: draft.avatarImageUrl }
                  : draft.avatarStyle === "INITIALS" && draft.displayName.trim()
                    ? {
                        kind: "initials",
                        initials: initialsFor(draft.displayName),
                      }
                    : { kind: "none" }
              }
              size="lg"
            />
            <Select
              value={draft.avatarStyle}
              onValueChange={(value) => {
                const option = AVATAR_OPTIONS.find((o) => o.value === value);
                if (!option) return;
                if (option.value === "IMAGE" && !draft.avatarImageId) {
                  fileInput.current?.click();
                  return;
                }
                update({ avatarStyle: option.value });
              }}
            >
              <SelectTrigger id="profile-avatar" className="w-48">
                <SelectValue>
                  {(value: string) =>
                    AVATAR_OPTIONS.find((o) => o.value === value)?.label
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {AVATAR_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPTED_IMAGE_TYPES.join(",")}
              className="hidden"
              aria-label="Avatar image file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void handleAvatarFile(file);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploading}
              onClick={() => fileInput.current?.click()}
            >
              <ImageUp className="size-4" />
              {uploading
                ? "Uploading..."
                : draft.avatarImageId
                  ? "Replace image"
                  : "Upload image"}
            </Button>
            {draft.avatarImageId && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  update({
                    avatarImageId: null,
                    avatarImageUrl: null,
                    avatarStyle:
                      draft.avatarStyle === "IMAGE"
                        ? "NONE"
                        : draft.avatarStyle,
                  })
                }
              >
                Remove image
              </Button>
            )}
          </div>
        </div>

        <div className="flex items-start gap-3 px-6 py-4">
          <input
            id="profile-published"
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-primary"
            checked={draft.published}
            onChange={(e) => update({ published: e.target.checked })}
          />
          <div className="space-y-1">
            <Label htmlFor="profile-published">Publish my profile</Label>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Worlds credited to your profile show this byline, and your profile
              page lists them. Unpublishing removes the credit from every world.
            </p>
          </div>
        </div>

        <div className="space-y-2 px-6 py-4">
          <p className="eyebrow text-muted-foreground">Byline preview</p>
          {preview ? (
            <WorldByline credit={preview} />
          ) : (
            <p className="text-sm text-muted-foreground">
              Add a display name and a handle to see your byline.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 px-6 py-4">
          <Button type="submit" disabled={saving || !dirty}>
            {saving ? "Saving..." : "Save profile"}
          </Button>
          {justSaved && !dirty && (
            <span className="text-sm text-muted-foreground">Saved</span>
          )}
          {saved.published && saved.handle && (
            <Link
              href={creatorPath(saved.handle)}
              className="ml-auto text-sm font-medium underline decoration-signal decoration-2 underline-offset-4"
            >
              View profile
            </Link>
          )}
          {showRestored && <RestoredDraftNote className="w-full" />}
          {error && (
            <p role="alert" className="w-full text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </form>
    </SignalPanel>
  );
}
