"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { LevelRequirement, RecordKnowledgeChange } from "@loreum/types";
import { requirementText } from "@loreum/references";
import { Button } from "@loreum/ui/button";
import { Input } from "@loreum/ui/input";
import { Label } from "@loreum/ui/label";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { SignalDot } from "@/components/signal-panel";
import { ProjectReferenceMarkdown } from "@/components/references/project-reference-markdown";
import { useCanAuthor } from "@/lib/project-context";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { SecretBadge } from "@/components/secret-controls";
import { knowledgeToSave, type KnowledgeDraft } from "@/lib/knowledge";
import { secretText, wordsOf } from "@/lib/live/use-meanwhile";
import { YourCharacterBadge } from "./entity-list";
import { RichTextField } from "./rich-text-field";
import { SectionEditButton, SectionForm, useSectionEdit } from "./section-edit";
import { SmoothHeight } from "./smooth-height";

export interface HeaderValues extends KnowledgeDraft {
  name: string;
  summary: string;
}

/**
 * Top of an entity record: type, name, other names, summary, and tags. The
 * name, summary, and who knows it are one section with its own Edit button;
 * Delete asks for confirmation first. A read-only world shows neither, and
 * only authors see Delete and "Who knows this?": a player may edit the name
 * and summary of their own character.
 */
export function EntityHeader({
  projectSlug,
  recordId,
  kind,
  name,
  summary,
  secret,
  yours = false,
  requirement,
  draftKey,
  onSave,
  onDelete,
  names,
  tags,
}: {
  projectSlug: string;
  recordId: string;
  kind: string;
  name: string;
  summary: string | null;
  /** Hidden from players and the public wiki. */
  secret: boolean;
  /** What it needs because of level lines in skill and tech trees. */
  requirement: LevelRequirement | null;
  /** From sectionDraftKey. */
  draftKey: string;
  /**
   * Receives the trimmed name, the summary (null when emptied), and the
   * secret flag and grants only when they changed, since the API refuses
   * them from players.
   */
  onSave: (values: {
    name: string;
    summary: string | null;
    secret?: boolean;
    knowledge?: RecordKnowledgeChange;
  }) => Promise<void>;
  /** Runs after the user confirms; reject to show the error in the dialog. */
  onDelete: () => Promise<void>;
  /** Whether the record is a character assigned to the player reading it. */
  yours?: boolean;
  /** The other names section, shown under the name. */
  names?: React.ReactNode;
  /** The tags section, shown under the summary. */
  tags?: React.ReactNode;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const canAuthor = useCanAuthor();
  const section = useSectionEdit<HeaderValues>({
    draftKey,
    initial: { name, summary: summary ?? "", secret, grants: null },
    meanwhile: wordsOf(
      { name: "Name", summary: "Summary", secret: "Who knows this?" },
      { secret: secretText },
    ),
    validate: (values) => (values.name.trim() ? null : "Enter a name."),
    onSave: (values) =>
      onSave({
        name: values.name.trim(),
        summary: values.summary.trim() || null,
        ...(values.secret !== secret && { secret: values.secret }),
        ...knowledgeToSave(values.grants),
      }),
  });

  return (
    <header>
      <div className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <p className="eyebrow flex items-center gap-2.5 pt-1 text-muted-foreground">
            <SignalDot />
            {kind}
            {yours && <YourCharacterBadge />}
            {secret && <SecretBadge />}
          </p>
          {canAuthor && (
            <Button
              variant="ghost"
              onClick={() => setConfirmingDelete(true)}
              className="text-muted-foreground hover:text-destructive"
            >
              <Trash2 />
              Delete
            </Button>
          )}
        </div>
        <ConfirmDeleteDialog
          open={confirmingDelete}
          onOpenChange={setConfirmingDelete}
          title={`Delete ${name}?`}
          description={`This removes the ${kind.toLowerCase()} and its relationships from your world. You can restore it from the world's history.`}
          confirmLabel={`Delete ${kind.toLowerCase()}`}
          onConfirm={onDelete}
        />

        <SmoothHeight view={section.editing}>
          {section.editing ? (
            <SectionForm section={section} className="mt-3 max-w-[70ch]">
              <div className="space-y-4">
                <div className="space-y-1">
                  <Label htmlFor="record-name">Name</Label>
                  <Input
                    id="record-name"
                    value={section.values.name}
                    onChange={(e) =>
                      section.setValues((v) => ({ ...v, name: e.target.value }))
                    }
                    className="h-12 font-display text-2xl font-semibold tracking-[-0.03em]"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="record-summary">Summary</Label>
                  <RichTextField
                    projectSlug={projectSlug}
                    id="record-summary"
                    label="Summary"
                    value={section.values.summary}
                    onChange={(summary) =>
                      section.setValues((v) => ({ ...v, summary }))
                    }
                    rows={3}
                    placeholder="A brief summary..."
                  />
                </div>
                <WhoKnows
                  id="record-secret"
                  projectSlug={projectSlug}
                  kind="entity"
                  recordId={recordId}
                  value={section.values}
                  onChange={({ secret, grants }) =>
                    section.setValues((v) => ({ ...v, secret, grants }))
                  }
                />
              </div>
            </SectionForm>
          ) : (
            <div className="mt-2 flex items-start justify-between gap-3">
              <h1 className="min-w-0 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-[1.08] tracking-[-0.035em] [overflow-wrap:anywhere]">
                {name}
              </h1>
              <SectionEditButton
                section={section}
                label="name and summary"
                className="mt-1 shrink-0"
              />
            </div>
          )}
        </SmoothHeight>

        {names && <div className="mt-2">{names}</div>}

        {requirement && (
          <p className="mt-2 text-sm">Needs {requirementText(requirement)}</p>
        )}

        <SmoothHeight view={section.editing}>
          {!section.editing && summary && (
            <div className="mt-3 max-w-[70ch]">
              <ProjectReferenceMarkdown
                projectSlug={projectSlug}
                className="text-lg leading-relaxed text-muted-foreground"
              >
                {summary}
              </ProjectReferenceMarkdown>
            </div>
          )}
        </SmoothHeight>

        {tags}
      </div>
    </header>
  );
}
