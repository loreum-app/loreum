"use client";

import { useState } from "react";
import Link from "next/link";
import {
  MapPin,
  MessagesSquare,
  MoreHorizontal,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type {
  Quest,
  QuestNode,
  QuestNodeInput,
  QuestStatus,
  UpdateQuestRequest,
  WorldKind,
} from "@loreum/types";
import { Button, buttonVariants } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { WhoKnows } from "@/components/knowledge/who-knows";
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";
import { CardPaths, type CardPathsProps } from "@/components/quests/card-paths";
import { DraftInput, DraftText } from "@/components/quests/draft-fields";
import { cardKind, QuestIcon } from "@/components/quests/icons";
import {
  inlinePickerClass,
  PanelRow,
  PickerRow,
} from "@/components/quests/panel-row";
import { SideField } from "@/components/quests/path-fields";
import { PersonAvatar } from "@/components/quests/person-avatar";
import { PhraseField } from "@/components/quests/phrase-field";
import { ShowQuestDialog } from "@/components/quests/show-quest-dialog";
import type { KnowledgeStore } from "@/lib/knowledge-store";
import { audienceLabel, playedAtTable, roleLabel } from "@/lib/members";
import { conversationHref } from "@/lib/quests/api";
import { QUEST_STATUS_LABELS, QUEST_STATUSES } from "@/lib/quests/list";
import type { QuestChoices } from "@/lib/quests/use-quest-choices";
import { cn } from "@/lib/utils";

const placeIcon = (
  <MapPin aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
);

/** The panel's title line, with its menu and close button. */
export function PanelHeader({
  icon: Icon,
  title,
  menu,
  onClose,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  title: string;
  /** Items for the More actions menu; without any it isn't shown. */
  menu?: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="flex min-h-8 items-center gap-2">
      <Icon aria-hidden className="size-4 shrink-0 text-signal-text" />
      <h2 className="min-w-0 flex-1 truncate text-[15px]">{title}</h2>
      {menu && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="icon" aria-label="More actions" />
            }
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button
        variant="ghost"
        size="icon"
        aria-label="Close panel"
        onClick={onClose}
      >
        <X />
      </Button>
    </div>
  );
}

/** Says which lists couldn't load, so an empty picker isn't a mystery. */
function ChoicesError({ choices }: { choices: QuestChoices }) {
  if (!choices.error) return null;
  return (
    <div role="alert" className="space-y-1.5 text-[13px] text-destructive">
      <p>{choices.error}</p>
      <Button variant="outline" size="sm" onClick={choices.retry}>
        Retry
      </Button>
    </div>
  );
}

function CharactersRow({
  node,
  choices,
  onChange,
  readOnly,
}: {
  node: QuestNode;
  choices: QuestChoices;
  onChange: (characterIds: string[]) => void;
  readOnly: boolean;
}) {
  const ids = node.characters.map((character) => character.id);
  const pickerId = `characters-${node.id}`;
  if (readOnly && ids.length === 0) return null;
  return (
    <PanelRow label="Characters" htmlFor={readOnly ? undefined : pickerId}>
      {node.characters.map((character) => (
        <span
          key={character.id}
          className="flex min-h-8 max-w-full items-center gap-1.5"
        >
          <PersonAvatar person={character} />
          <span className="truncate">{character.name}</span>
          {!readOnly && (
            <button
              type="button"
              aria-label={`Remove ${character.name}`}
              className="-mr-1 rounded p-1 text-muted-foreground hover:text-foreground"
              onClick={() => onChange(ids.filter((id) => id !== character.id))}
            >
              <X aria-hidden className="size-3.5" />
            </button>
          )}
        </span>
      ))}
      {!readOnly && (
        <Combobox
          id={pickerId}
          options={choices.characters.filter(
            (choice) => !ids.includes(choice.value),
          )}
          value=""
          onValueChange={(id) => id && onChange([...ids, id])}
          placeholder="Add"
          searchPlaceholder="Search for a character..."
          emptyMessage="No character matches."
          className={inlinePickerClass}
        />
      )}
    </PanelRow>
  );
}

/** The fields of the selected card. Each one is saved on its own. */
export function CardPanel({
  focusTitle,
  choices,
  onDelete,
  onClose,
  ...paths
}: CardPathsProps & {
  /** Selects the title's text, for a card that was just added. */
  focusTitle: boolean;
  choices: QuestChoices;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { node, onChange, readOnly, phrases } = paths;
  const { icon, label } = cardKind(node.kind);
  const change = (fields: Omit<QuestNodeInput, "id">) =>
    onChange({ nodes: [{ id: node.id, ...fields }] });
  const events = choices.events.map((event) => ({
    value: event.id,
    label: event.name,
    sublabel: event.date,
  }));

  return (
    <div className="space-y-4">
      <PanelHeader
        icon={icon}
        title={label}
        onClose={onClose}
        menu={
          readOnly ? undefined : (
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 />
              Delete card
            </DropdownMenuItem>
          )
        }
      />
      {node.kind === "CONVERSATION" ? (
        <p className="font-display text-base font-semibold tracking-[-0.01em]">
          {node.title}
        </p>
      ) : (
        <DraftInput
          id={`title-${node.id}`}
          label="Title"
          value={node.title}
          required
          readOnly={readOnly}
          autoFocus={focusTitle}
          onSave={(title) => change({ title })}
        />
      )}
      {node.conversation && (
        <Link
          href={conversationHref(phrases.projectSlug, node.conversation.slug)}
          className={cn(buttonVariants({ variant: "outline" }), "w-full")}
        >
          <MessagesSquare />
          Open conversation
        </Link>
      )}
      <DraftText
        id={`description-${node.id}`}
        label="What happens"
        projectSlug={phrases.projectSlug}
        value={node.description}
        readOnly={readOnly}
        rows={2}
        onSave={(description) => change({ description })}
      />
      <div className="border-y py-1.5 empty:hidden">
        <PickerRow
          id={`place-${node.id}`}
          label="Place"
          noun="place"
          icon={placeIcon}
          selected={node.location}
          choices={choices.places}
          readOnly={readOnly}
          onChange={(locationId) => change({ locationId })}
        />
        <CharactersRow
          node={node}
          choices={choices}
          readOnly={readOnly}
          onChange={(characterIds) => change({ characterIds })}
        />
        <PickerRow
          id={`event-${node.id}`}
          label="Timeline event"
          noun="timeline event"
          selected={node.timelineEvent}
          choices={events}
          readOnly={readOnly}
          onChange={(timelineEventId) => change({ timelineEventId })}
        />
      </div>
      {node.kind === "STEP" && (!readOnly || node.makesTrue.length > 0) && (
        <SideField
          label="Makes true"
          htmlFor={readOnly ? undefined : `makes-true-${node.id}`}
        >
          <PhraseField
            id={`makes-true-${node.id}`}
            kind="makesTrue"
            value={node.makesTrue}
            onChange={(makesTrue) => change({ makesTrue })}
            readOnly={readOnly}
            context={phrases}
          />
        </SideField>
      )}
      <CardPaths {...paths} />
      <ChoicesError choices={choices} />
    </div>
  );
}

/** Shown while several cards are selected. */
export function SelectedCardsPanel({
  count,
  onDelete,
  onClose,
  readOnly,
}: {
  count: number;
  onDelete: () => void;
  onClose: () => void;
  readOnly: boolean;
}) {
  return (
    <div className="space-y-4">
      <PanelHeader
        icon={QuestIcon}
        title={`${count} cards selected`}
        onClose={onClose}
      />
      {!readOnly && (
        <>
          <p className="text-sm text-muted-foreground">
            Drag any of them to move them together.
          </p>
          <Button variant="destructive" onClick={onDelete}>
            <Trash2 />
            Delete {count} cards
          </Button>
        </>
      )}
    </div>
  );
}

/** The quest's own fields. Each one is saved on its own. */
export function QuestDetailsPanel({
  projectSlug,
  worldKind,
  quest,
  knowledge,
  choices,
  onChange,
  onDelete,
  onClose,
  readOnly,
}: {
  projectSlug: string;
  worldKind: WorldKind;
  quest: Quest;
  knowledge: KnowledgeStore;
  choices: QuestChoices;
  onChange: (details: UpdateQuestRequest) => void;
  onDelete: () => Promise<void>;
  onClose: () => void;
  readOnly: boolean;
}) {
  const [deleting, setDeleting] = useState(false);
  const [showing, setShowing] = useState(false);
  const audience = audienceLabel(worldKind);
  const author = roleLabel(worldKind, "AUTHOR");
  return (
    <div className="space-y-4">
      <PanelHeader
        icon={QuestIcon}
        title="Quest details"
        onClose={onClose}
        menu={
          readOnly ? undefined : (
            <DropdownMenuItem
              variant="destructive"
              onClick={() => setDeleting(true)}
            >
              <Trash2 />
              Delete quest
            </DropdownMenuItem>
          )
        }
      />
      <DraftInput
        id="quest-details-name"
        label="Name"
        value={quest.name}
        required
        readOnly={readOnly}
        onSave={(name) => onChange({ name })}
      />
      <DraftText
        id="quest-details-summary"
        label="Summary"
        projectSlug={projectSlug}
        value={quest.summary}
        readOnly={readOnly}
        rows={3}
        onSave={(summary) => onChange({ summary })}
      />
      <DraftText
        id="quest-details-notes"
        label={`Notes for ${author}s`}
        projectSlug={projectSlug}
        value={quest.notes}
        readOnly={readOnly}
        rows={3}
        onSave={(notes) => onChange({ notes })}
      />
      <div className="border-y py-1.5">
        <PanelRow
          label="Status"
          htmlFor={readOnly ? undefined : "quest-details-status"}
        >
          {readOnly ? (
            QUEST_STATUS_LABELS[quest.status]
          ) : (
            <Select
              value={quest.status}
              onValueChange={(status) =>
                status && onChange({ status: status as QuestStatus })
              }
              items={QUEST_STATUS_LABELS}
            >
              <SelectTrigger id="quest-details-status" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {QUEST_STATUSES.map((status) => (
                  <SelectItem key={status} value={status}>
                    {QUEST_STATUS_LABELS[status]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </PanelRow>
        <PanelRow
          label="Who knows this?"
          htmlFor={readOnly ? undefined : "quest-details-knowledge"}
        >
          {readOnly ? (
            quest.shownToPlayers ? (
              "Everyone"
            ) : (
              "Secret"
            )
          ) : (
            <WhoKnows
              id="quest-details-knowledge"
              projectSlug={projectSlug}
              kind="quest"
              recordId={quest.id}
              hideLabel
              value={{ secret: !quest.shownToPlayers, grants: null }}
              store={knowledge}
              onChange={({ secret }) =>
                secret ? onChange({ shownToPlayers: false }) : setShowing(true)
              }
              className="max-w-full"
            />
          )}
        </PanelRow>
        <PickerRow
          id="quest-details-giver"
          label="Quest giver"
          noun="quest giver"
          icon={quest.giver && <PersonAvatar person={quest.giver} />}
          selected={quest.giver}
          choices={choices.givers}
          readOnly={readOnly}
          onChange={(giverId) => onChange({ giverId })}
        />
        <PickerRow
          id="quest-details-place"
          label="Place"
          noun="place"
          icon={placeIcon}
          selected={quest.location}
          choices={choices.places}
          readOnly={readOnly}
          onChange={(locationId) => onChange({ locationId })}
        />
        <PickerRow
          id="quest-details-part"
          label="Part of"
          noun="part of a work"
          selected={
            quest.part && {
              id: quest.part.chapterId,
              name: `${quest.part.title}, ${quest.part.workTitle}`,
            }
          }
          choices={choices.parts}
          emptyMessage={
            choices.workCount === 0 ? "This world has no works yet." : undefined
          }
          readOnly={readOnly}
          onChange={(chapterId) => onChange({ chapterId })}
        />
      </div>
      <p className="flex gap-2 text-[13px] text-muted-foreground">
        <Users aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {quest.shownToPlayers
          ? `Your ${audience} see the name, summary, status, quest giver, and reward. Nothing else on this page reaches them.`
          : playedAtTable(worldKind)
            ? "Hidden from players, except those who know it. They see the name, summary, status, quest giver, and reward."
            : `Hidden from ${audience}. Once shown, they see the name, summary, status, quest giver, and reward.`}
      </p>
      <DraftInput
        id="quest-details-reward"
        label="Reward"
        value={quest.reward ?? ""}
        readOnly={readOnly}
        onSave={(reward) => onChange({ reward: reward || null })}
      />
      <DraftInput
        id="quest-details-level"
        label="Recommended level"
        value={quest.recommendedLevel ?? ""}
        readOnly={readOnly}
        placeholder="3 to 5"
        maxLength={50}
        onSave={(level) => onChange({ recommendedLevel: level || null })}
      />
      <ChoicesError choices={choices} />
      <ShowQuestDialog
        open={showing}
        onOpenChange={setShowing}
        questName={quest.name}
        audience={audience}
        onConfirm={() => onChange({ shownToPlayers: true })}
      />
      <ConfirmDeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete "${quest.name}"?`}
        description="The quest and its flowchart are removed. Its conversations stay. You can restore it from History."
        confirmLabel="Delete quest"
        onConfirm={onDelete}
      />
    </div>
  );
}
