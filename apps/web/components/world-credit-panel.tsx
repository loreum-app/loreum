"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type {
  MyProfile,
  WorldCredit,
  WorldCreditKind,
  WorldCreditSetting,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { api, ApiError } from "@/lib/api";
import {
  clearDraft,
  draftKey,
  restoreDraft,
  sameValues,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { CREDIT_LABELS, profileCreditPreview } from "@/lib/profile";
import { WorldByline } from "@/components/world-byline";

const CREDIT_KINDS = Object.keys(CREDIT_LABELS) as WorldCreditKind[];

/** The credit form's inputs, as typed. */
interface CreditFields {
  kind: WorldCreditKind;
  name: string;
  url: string;
}

/** The credit the fields save; a name and link apply only to CUSTOM. */
function creditRequest({ kind, name, url }: CreditFields): WorldCreditSetting {
  return {
    kind,
    name: kind === "CUSTOM" ? name.trim() || null : null,
    url: kind === "CUSTOM" ? url.trim() || null : null,
  };
}

function sameCredit(fields: CreditFields, saved: CreditFields): boolean {
  return sameValues(creditRequest(fields), creditRequest(saved));
}

/** The part of the settings' address that leads here. */
const SECTION_ID = "credit";

/** Who the world's public pages credit. Saved separately from the details form. */
export function WorldCreditPanel() {
  const { project, setProject } = useProject();
  // A read-only world shows the credit in disabled fields, without Save, and
  // ignores a kept draft it couldn't save.
  const readOnly = useWorldReadOnly();
  // Unsaved fields are kept as a draft, so they outlive a reload and the
  // navigation that follows renaming the project.
  const storageKey = draftKey(project.id, "world-credit");
  const savedFields: CreditFields = {
    kind: project.creditKind,
    name: project.creditName ?? "",
    url: project.creditUrl ?? "",
  };
  const [restored] = useState(() =>
    readOnly ? undefined : restoreDraft(storageKey, savedFields, sameCredit),
  );
  const [kind, setKind] = useState<WorldCreditKind>(
    CREDIT_KINDS.find((k) => k === restored?.kind) ?? project.creditKind,
  );
  const [name, setName] = useState(restored?.name ?? project.creditName ?? "");
  const [url, setUrl] = useState(restored?.url ?? project.creditUrl ?? "");
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [profileError, setProfileError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<MyProfile>("/me/profile")
      .then(setProfile)
      .catch(() => setProfileError(true));
  }, []);

  // The panel isn't there yet when the browser looks for the address's part.
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (window.location.hash === `#${SECTION_ID}`) {
      section.current?.scrollIntoView?.({ block: "start" });
    }
  }, []);

  const request = creditRequest({ kind, name, url });
  const dirty = !sameCredit({ kind, name, url }, savedFields);
  useStoredDraft(storageKey, { kind, name, url }, dirty);
  const [showRestored] = useRestoredDraft(dirty, restored !== undefined);
  useUnsavedChangesGuard(dirty, () => {
    clearDraft(storageKey);
    setKind(project.creditKind);
    setName(project.creditName ?? "");
    setUrl(project.creditUrl ?? "");
  });

  const preview: WorldCredit =
    kind === "PROFILE"
      ? profile?.published
        ? profileCreditPreview(profile)
        : null
      : kind === "CUSTOM" && request.name
        ? { kind: "custom", name: request.name, url: request.url }
        : null;

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || !dirty) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const credit = await api<WorldCreditSetting>(
        `/projects/${project.slug}/credit`,
        { method: "PUT", body: JSON.stringify(request) },
      );
      clearDraft(storageKey);
      setProject({
        ...project,
        creditKind: credit.kind,
        creditName: credit.name,
        creditUrl: credit.url,
      });
      setSaved(true);
    } catch (err: unknown) {
      setError(
        err instanceof ApiError ? err.message : "Couldn't save the credit.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section ref={section} id={SECTION_ID} className="scroll-mt-20 space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Credit</h2>
        <p className="text-sm text-muted-foreground">
          The byline on this world&apos;s public wiki and in the worlds
          directory.
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="world-credit-kind">Credit</Label>
          <Select
            value={kind}
            onValueChange={(next) => {
              const match = CREDIT_KINDS.find((k) => k === next);
              if (match) {
                setKind(match);
                setSaved(false);
              }
            }}
            disabled={readOnly}
          >
            <SelectTrigger id="world-credit-kind" className="w-56">
              <SelectValue>
                {(value: WorldCreditKind) => CREDIT_LABELS[value]}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {CREDIT_KINDS.map((option) => (
                <SelectItem key={option} value={option}>
                  {CREDIT_LABELS[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {kind === "PROFILE" && profile && !profile.published && (
          <p className="text-sm text-muted-foreground">
            Your public profile isn&apos;t published, so this world shows no
            credit until you publish it.{" "}
            <Link
              href="/account"
              className="font-medium text-foreground underline decoration-signal decoration-2 underline-offset-4"
            >
              Set up your profile
            </Link>
          </p>
        )}

        {kind === "PROFILE" && profileError && (
          <p className="text-sm text-destructive">
            Couldn&apos;t check your public profile.
          </p>
        )}

        {kind === "CUSTOM" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="world-credit-name">Name</Label>
              <Input
                id="world-credit-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setSaved(false);
                }}
                placeholder="Pen name, studio, or group"
                maxLength={80}
                disabled={readOnly}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="world-credit-url">Link (optional)</Label>
              <Input
                id="world-credit-url"
                type="url"
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setSaved(false);
                }}
                placeholder="https://"
                maxLength={300}
                disabled={readOnly}
              />
            </div>
          </div>
        )}

        {preview && (
          <div className="rounded-lg border px-4 py-3">
            <WorldByline credit={preview} />
          </div>
        )}

        {showRestored && <RestoredDraftNote />}
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!readOnly && (
          <div className="flex items-center gap-3">
            <Button
              type="submit"
              disabled={
                saving || !dirty || (kind === "CUSTOM" && !request.name)
              }
            >
              {saving ? "Saving..." : "Save credit"}
            </Button>
            {saved && !dirty && (
              <span className="text-sm text-muted-foreground">Saved</span>
            )}
          </div>
        )}
      </form>
    </section>
  );
}
