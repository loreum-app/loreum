"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import {
  clearDraft,
  draftKey,
  restoreDraft,
  useRestoredDraft,
  useStoredDraft,
} from "@/lib/drafts";
import { RestoredDraftNote } from "@/components/restored-draft-note";
import { useMembership } from "@/lib/membership-context";
import { useProject, useWorldReadOnly } from "@/lib/project-context";
import { LiveRecordPage } from "@/components/live/live-record";
import { EditConflicts } from "@/components/workspace/edit-conflicts";
import { useLivePage } from "@/lib/live/live-page";
import { wordsOf } from "@/lib/live/use-meanwhile";
import { useRecordForm } from "@/lib/live/use-record-form";
import { useUnsavedChangesGuard } from "@/lib/unsaved-changes";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import { Textarea } from "@loreum/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";

interface StyleGuide {
  pov?: string | null;
  tense?: string | null;
  voice?: string | null;
  tone?: string | null;
  pacing?: string | null;
  dialogueRules?: string | null;
  proseStyle?: string | null;
  vocabulary?: string | null;
  customRules?: string | null;
}

const POV_OPTIONS = [
  { value: "", label: "Not set" },
  { value: "first", label: "First person" },
  { value: "second", label: "Second person" },
  { value: "third-limited", label: "Third person (limited)" },
  { value: "third-omniscient", label: "Third person (omniscient)" },
];

const TENSE_OPTIONS = [
  { value: "", label: "Not set" },
  { value: "past", label: "Past tense" },
  { value: "present", label: "Present tense" },
];

const TEXT_FIELDS: {
  key: keyof StyleGuide;
  label: string;
  placeholder: string;
}[] = [
  {
    key: "voice",
    label: "Voice",
    placeholder:
      "Describe the narrative voice: formal vs. casual, literary vs. conversational, distant vs. intimate...",
  },
  {
    key: "tone",
    label: "Tone",
    placeholder:
      "Overall emotional register: dark, whimsical, clinical, warm, sardonic, epic...",
  },
  {
    key: "pacing",
    label: "Pacing",
    placeholder:
      "How scenes should flow: short punchy paragraphs for action, longer for introspection...",
  },
  {
    key: "dialogueRules",
    label: "Dialogue rules",
    placeholder:
      "Dialogue formatting: tag style, punctuation, dialect conventions, inner monologue...",
  },
  {
    key: "proseStyle",
    label: "Prose style",
    placeholder:
      "Sentence structure preferences: length variation, figurative language, sensory detail...",
  },
  {
    key: "vocabulary",
    label: "Vocabulary",
    placeholder:
      "Terminology preferences: banned words, preferred terms, in-world jargon, anachronisms to avoid...",
  },
  {
    key: "customRules",
    label: "Custom rules",
    placeholder:
      "Any additional conventions: chapter structure, scene transitions, POV switches, content guidelines...",
  },
];

const FIELDS = [
  "pov",
  "tense",
  ...TEXT_FIELDS.map(({ key }) => key),
] as (keyof StyleGuide)[];

const optionLabel = (options: { value: string; label: string }[]) => {
  return (value: unknown) => options.find((o) => o.value === value)?.label;
};

const CONFLICT_WORDS = wordsOf(
  {
    pov: "Point of view",
    tense: "Tense",
    ...Object.fromEntries(TEXT_FIELDS.map(({ key, label }) => [key, label])),
  },
  { pov: optionLabel(POV_OPTIONS), tense: optionLabel(TENSE_OPTIONS) },
);

/** The guide as stored, with null for each field that nobody has set. */
function storedGuide(guide: StyleGuide): StyleGuide {
  return Object.fromEntries(FIELDS.map((key) => [key, guide[key] ?? null]));
}

const normalize = (guide: StyleGuide): StyleGuide =>
  Object.fromEntries(FIELDS.map((key) => [key, guide[key] ?? ""]));

export default function StyleGuidePage() {
  if (useMembership()?.role === "PLAYER") {
    return (
      <p className="py-24 text-center text-muted-foreground">
        Only authors can read the style guide.
      </p>
    );
  }
  return <StyleGuideForm />;
}

function StyleGuideForm() {
  const { project } = useProject();
  // A read-only world shows the guide in disabled fields, without Save, and
  // ignores a draft kept from before, which it couldn't save.
  const readOnly = useWorldReadOnly();
  const [guide, setGuide] = useState<StyleGuide>({});
  const [stored, setStored] = useState<StyleGuide | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const readGuide = useCallback(
    async () =>
      storedGuide(
        await api<StyleGuide>(`/projects/${project.slug}/style-guide`),
      ),
    [project.slug],
  );
  const edit = useRecordForm<StyleGuide, StyleGuide>({
    record: stored,
    read: readGuide,
    valuesOf: normalize,
    values: guide,
    setValues: setGuide,
    words: CONFLICT_WORDS,
  });
  const original = edit.opened ?? {};
  const dirty = JSON.stringify(guide) !== JSON.stringify(original);
  const [showRestored, markRestored] = useRestoredDraft(dirty);
  // Unsaved fields are kept as a draft, restored when the guide loads.
  const storageKey = draftKey(project.id, "style-guide");

  const live = useLivePage({
    record: { model: "StyleGuide", id: project.id },
    shown: stored,
    load: readGuide,
    show: (next) => {
      setStored(next);
      // With unsaved changes the fields stay, and saving merges them.
      if (dirty) return;
      setGuide(normalize(next));
      edit.begin(next);
    },
  });
  const { beginEditing } = live;
  useEffect(() => {
    if (dirty) return beginEditing();
  }, [dirty, beginEditing]);

  // The form counts its changes from what it opened with.
  const begin = useRef(edit.begin);
  useEffect(() => {
    let stale = false;
    readGuide()
      .then((data) => {
        if (stale) return;
        const normalized = normalize(data);
        const restored = readOnly ? null : restoreDraft(storageKey, normalized);
        if (restored) markRestored();
        setGuide(restored ?? normalized);
        setStored(data);
        begin.current(data, restored ? storageKey : undefined);
      })
      .catch(() => {
        if (!stale) setError("Failed to load style guide");
      })
      .finally(() => {
        if (!stale) setLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [readGuide, storageKey, markRestored, readOnly]);

  useStoredDraft(storageKey, guide, dirty, edit.live ? original : undefined);
  useUnsavedChangesGuard(dirty, () => {
    clearDraft(storageKey);
    if (!stored) return;
    setGuide(normalize(stored));
    edit.begin(stored);
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !dirty) return;

    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await edit.save(async ({ values, record, checked }) => {
        // A cleared field is sent as null; undefined would drop it from the
        // JSON body and leave the stored value in place.
        const body: Record<string, string | null> = {};
        for (const key of FIELDS) {
          const val = values[key];
          if (val !== (record[key] ?? "")) {
            body[key] = val || null;
          }
        }
        const updated = storedGuide(
          await api<StyleGuide>(`/projects/${project.slug}/style-guide`, {
            method: "PUT",
            body: JSON.stringify(checked(body)),
          }),
        );
        clearDraft(storageKey);
        setGuide(normalize(updated));
        setStored(updated);
        edit.begin(updated);
        setSaved(true);
      });
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to save style guide",
      );
    } finally {
      setSaving(false);
    }
  };

  const setField = (key: keyof StyleGuide, value: string) => {
    setGuide((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
  };

  if (loading) {
    return (
      <div className="p-4 md:p-6">
        <p className="text-muted-foreground">Loading style guide...</p>
      </div>
    );
  }

  return (
    <LiveRecordPage live={live} model="StyleGuide" id={project.id}>
      <div className="p-4 md:p-6">
        <div className="mb-6">
          <h1>Style Guide</h1>
          <p className="text-sm text-muted-foreground">
            Define the voice, tone, and writing conventions for this world. AI
            tools and collaborators use these rules when writing prose.
          </p>
        </div>

        <form onSubmit={handleSave} className="max-w-3xl space-y-6">
          <div className="grid gap-6 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="sg-pov">Point of view</Label>
              <Select
                value={guide.pov ?? ""}
                onValueChange={(v) => setField("pov", v ?? "")}
                disabled={readOnly}
              >
                <SelectTrigger id="sg-pov">
                  <SelectValue>
                    {(value: string | null) =>
                      POV_OPTIONS.find((o) => o.value === value)?.label ??
                      "Not set"
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {POV_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sg-tense">Tense</Label>
              <Select
                value={guide.tense ?? ""}
                onValueChange={(v) => setField("tense", v ?? "")}
                disabled={readOnly}
              >
                <SelectTrigger id="sg-tense">
                  <SelectValue>
                    {(value: string | null) =>
                      TENSE_OPTIONS.find((o) => o.value === value)?.label ??
                      "Not set"
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {TENSE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {TEXT_FIELDS.map(({ key, label, placeholder }) => (
            <div key={key} className="space-y-2">
              <Label htmlFor={`sg-${key}`}>{label}</Label>
              <Textarea
                id={`sg-${key}`}
                value={(guide[key] as string) ?? ""}
                onChange={(e) => setField(key, e.target.value)}
                placeholder={placeholder}
                rows={3}
                disabled={readOnly}
              />
            </div>
          ))}

          {showRestored && <RestoredDraftNote />}
          <EditConflicts conflicts={edit.conflicts} />
          {error && <p className="text-sm text-destructive">{error}</p>}

          {!readOnly && (
            <div className="flex items-center gap-3">
              <Button
                type="submit"
                disabled={
                  saving || !stored || !dirty || edit.conflicts.length > 0
                }
              >
                {saving ? "Saving..." : "Save changes"}
              </Button>
              {saved && !dirty && (
                <span className="text-sm text-muted-foreground">Saved</span>
              )}
            </div>
          )}
        </form>
      </div>
    </LiveRecordPage>
  );
}
