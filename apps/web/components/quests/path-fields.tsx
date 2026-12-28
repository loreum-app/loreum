"use client";

import { Plus } from "lucide-react";
import type { Quest, QuestNodeKind, QuestPathInput } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { Label } from "@loreum/ui/label";
import { AddCardMenu } from "@/components/quests/add-card-menu";
import { cardKind, CardIcon } from "@/components/quests/icons";
import { QuestChip } from "@/components/quests/quest-rows";
import {
  ConditionsField,
  OutcomesField,
  type FactsContext,
} from "@/components/quests/fact-uses-field";
import { cardTitle, type PathRow } from "@/lib/quests/flow";

/** A label in the panel's narrow left column, with its field beside it. */
export function SideField({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[76px_minmax(0,1fr)] items-start gap-2">
      <Label
        htmlFor={htmlFor}
        className="min-h-7 text-[13px] font-normal text-muted-foreground"
      >
        {label}
      </Label>
      <div className="flex min-h-7 min-w-0 flex-col justify-center">
        {children}
      </div>
    </div>
  );
}

/** Which card a path leads to, or a menu that adds the card it leads to. */
export function LeadsTo({
  quest,
  row,
  onConnect,
  onAddCard,
  readOnly,
}: {
  quest: Quest;
  row: PathRow;
  onConnect: (row: PathRow, toNodeId: string | null) => void;
  onAddCard: (kind: QuestNodeKind, from: PathRow) => void;
  readOnly: boolean;
}) {
  const id = `leads-to-${row.nodeId}-${row.key}`;
  const target = quest.nodes.find((node) => node.id === row.toNodeId);
  if (readOnly) {
    return (
      <SideField label="Leads to">
        {target ? (
          <span>
            <QuestChip className="max-w-full">
              <CardIcon kind={target.kind} />
              <span className="truncate">{cardTitle(target)}</span>
            </QuestChip>
          </span>
        ) : (
          <span className="text-[13px] text-signal-text">Nowhere yet</span>
        )}
      </SideField>
    );
  }
  return (
    <SideField label="Leads to" htmlFor={id}>
      <div className="flex min-w-0 items-center gap-1.5">
        <Combobox
          id={id}
          options={quest.nodes
            .filter((node) => node.id !== row.nodeId)
            .map((node) => ({
              value: node.id,
              label: cardTitle(node),
              sublabel: cardKind(node.kind).label,
            }))}
          value={target?.id ?? ""}
          onValueChange={(value) => onConnect(row, value || null)}
          placeholder="Nowhere yet"
          searchPlaceholder="Search cards..."
          emptyMessage="No cards match."
          clearLabel="Lead nowhere yet"
        />
        {!target && (
          <AddCardMenu
            trigger={
              <Button variant="outline" size="icon" aria-label="New card">
                <Plus />
              </Button>
            }
            onAdd={(kind) => onAddCard(kind, row)}
          />
        )}
      </div>
    </SideField>
  );
}

/** What an option needs, and what picking it changes. */
export function OptionFacts({
  row,
  onChange,
  readOnly,
  context,
}: {
  row: PathRow;
  onChange: (change: Pick<QuestPathInput, "conditions" | "outcomes">) => void;
  readOnly: boolean;
  context: FactsContext;
}) {
  const idOf = (part: string) => `${part}-${row.nodeId}-${row.key}`;
  return (
    <>
      {(!readOnly || row.conditions.length > 0) && (
        <SideField
          label="Only if"
          htmlFor={readOnly ? undefined : idOf("only-if")}
        >
          <ConditionsField
            id={idOf("only-if")}
            value={row.conditions}
            onChange={(conditions) => onChange({ conditions })}
            readOnly={readOnly}
            context={context}
          />
        </SideField>
      )}
      {(!readOnly || row.outcomes.length > 0) && (
        <SideField
          label="Changes"
          htmlFor={readOnly ? undefined : idOf("changes")}
        >
          <OutcomesField
            id={idOf("changes")}
            value={row.outcomes}
            onChange={(outcomes) => onChange({ outcomes })}
            readOnly={readOnly}
            context={context}
          />
        </SideField>
      )}
    </>
  );
}
