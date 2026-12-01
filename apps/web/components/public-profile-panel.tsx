"use client";

import { useState } from "react";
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
import { Plus, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import {
  creatorPath,
  normalizeHandleInput,
  profileCreditPreview,
  readableProfileError,
} from "@/lib/profile";
import { SignalPanel } from "@/components/signal-panel";
import { WorldByline } from "@/components/world-byline";

const MAX_LINKS = 5;

// Avatar uploads will add an image option here; until then a profile shows
// initials or no avatar.
const AVATAR_OPTIONS: { value: ProfileAvatarStyle; label: string }[] = [
  { value: "NONE", label: "No avatar" },
  { value: "INITIALS", label: "Initials" },
];

interface Draft {
  handle: string;
  displayName: string;
  bio: string;
  links: ProfileLink[];
  avatarStyle: ProfileAvatarStyle;
  published: boolean;
}

function toDraft(profile: MyProfile): Draft {
  return {
    handle: profile.handle ?? "",
    displayName: profile.displayName ?? "",
    bio: profile.bio ?? "",
    links: profile.links,
    avatarStyle: profile.avatarStyle,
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
    published: draft.published,
  };
}

const rowClass = "space-y-2 px-6 py-4";

/**
 * The account's public profile: the only identity shown on public pages.
 * Editing it never touches the Google name, email, or picture.
 */
export function PublicProfilePanel({
  profile: saved,
  onSaved,
}: {
  profile: MyProfile;
  onSaved: (profile: MyProfile) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(saved));
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
  const dirty =
    JSON.stringify(request) !== JSON.stringify(toRequest(toDraft(saved)));
  const preview = profileCreditPreview(request);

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
          Public pages show this profile, never your Google name, email, or
          picture.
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
          <Select
            value={draft.avatarStyle}
            onValueChange={(value) => {
              const option = AVATAR_OPTIONS.find((o) => o.value === value);
              if (option) update({ avatarStyle: option.value });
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
