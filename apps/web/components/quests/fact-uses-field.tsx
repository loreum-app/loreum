"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Check, Lock, X } from "lucide-react";
import {
  FACT_LIMITS,
  factPhrase,
  factValueProblem,
  factValueText,
  newFactName,
  operatorWords,
  type FactOperator,
} from "@loreum/references";
import {
  QUEST_LIMITS,
  type CreateStoryFactRequest,
  type StoryCondition,
  type StoryConditionInput,
  type StoryFact,
  type StoryFactPlace,
  type StoryFactRef,
  type StoryFactType,
  type StoryFactValue,
  type StoryOutcome,
  type StoryOutcomeInput,
} from "@loreum/types";
import { Button } from "@loreum/ui/button";
import { Combobox } from "@loreum/ui/combobox";
import { Input } from "@loreum/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { FactChip } from "@/components/quests/fact-chip";
import { failureMessage, placeHref } from "@/lib/quests/api";
import {
  FACT_OPERATORS,
  factInputs,
  factNamed,
  FACT_TYPE_LABELS,
  FACT_TYPES,
  readTypedUse,
  type FactUse,
  type FactUseInput,
  type OperatorsByType,
} from "@/lib/quests/story-facts";

/** What a panel needs to show, pick, and create story facts. */
export interface FactsContext {
  projectSlug: string;
  /** The quest or conversation being edited. */
  recordId: string;
  facts: readonly StoryFact[];
  /** Whether the world's facts have loaded. */
  complete: boolean;
  /** Selects the card, path, or line of this record that has the id. */
  onShowPart: (partId: string) => void;
  /** Saves a new fact and adds it to `facts`. */
  createFact: (request: CreateStoryFactRequest) => Promise<StoryFact>;
}

interface FieldProps {
  /** The picker's id, so a label can name it. */
  id: string;
  readOnly: boolean;
  context: FactsContext;
}

/** What has to hold for an option to open or a line to be said. */
export function ConditionsField(
  props: FieldProps & {
    value: readonly StoryCondition[];
    onChange: (conditions: StoryConditionInput[]) => void;
  },
) {
  return (
    <FactUsesField
      {...props}
      part="conditions"
      operators={FACT_OPERATORS.conditions}
      startWith={{ BOOLEAN: "EQUALS", NUMBER: "AT_LEAST", TEXT: "EQUALS" }}
    />
  );
}

/** The facts that a card, option, or line changes. */
export function OutcomesField(
  props: FieldProps & {
    value: readonly StoryOutcome[];
    onChange: (outcomes: StoryOutcomeInput[]) => void;
  },
) {
  return (
    <FactUsesField
      {...props}
      part="outcomes"
      operators={FACT_OPERATORS.outcomes}
      startWith={{ BOOLEAN: "SET", NUMBER: "ADD", TEXT: "SET" }}
    />
  );
}

/** How many places a fact names before it only counts the rest. */
const NAMED_PLACES = 3;

function PlaceLink({
  place,
  context,
}: {
  place: StoryFactPlace;
  context: FactsContext;
}) {
  const text = place.part.text || place.name;
  const linkClass =
    "text-left text-link underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";
  return place.id === context.recordId ? (
    <button
      type="button"
      className={linkClass}
      onClick={() => context.onShowPart(place.part.id)}
    >
      {text}
    </button>
  ) : (
    <>
      <Link href={placeHref(context.projectSlug, place)} className={linkClass}>
        {text}
      </Link>
      {place.part.text && ` (${place.name})`}
    </>
  );
}

function Places({
  label,
  places,
  context,
}: {
  label: string;
  places: readonly StoryFactPlace[];
  context: FactsContext;
}) {
  const more = places.length - NAMED_PLACES;
  return (
    <p className="text-[13px] break-words text-muted-foreground">
      {label}{" "}
      {places.slice(0, NAMED_PLACES).map((place, index) => (
        <span key={`${place.part.id}-${index}`}>
          {index > 0 && ", "}
          <PlaceLink place={place} context={context} />
        </span>
      ))}
      {more > 0 && ` and ${more} more`}
    </p>
  );
}

/** Where the fact of a condition changes, or the fact of an outcome is checked. */
function UsedElsewhere({
  part,
  use,
  context,
}: {
  part: "conditions" | "outcomes";
  use: { fact: StoryFactRef; value: StoryFactValue | null };
  context: FactsContext;
}) {
  const fact = context.facts.find((other) => other.id === use.fact.id);
  // Until the world's facts load, another quest may still use it.
  if (!fact || !context.complete) return null;
  if (part === "outcomes") {
    return fact.checkedBy.length > 0 ? (
      <Places label="Checked in" places={fact.checkedBy} context={context} />
    ) : (
      <p className="text-[13px] text-muted-foreground">
        Nothing checks this yet.
      </p>
    );
  }
  const becomesTrue = use.value === true;
  const changes = becomesTrue
    ? fact.changedBy.filter((change) => change.value === true)
    : fact.changedBy;
  if (changes.length > 0) {
    return (
      <Places
        label={becomesTrue ? "Becomes true in" : "Changed in"}
        places={changes}
        context={context}
      />
    );
  }
  return (
    <p className="text-[13px] text-muted-foreground">
      {fact.changedBy.length > 0
        ? "Nothing makes this true."
        : "No quest or conversation changes this, so the game or whoever runs the story decides."}
    </p>
  );
}

/** Why typed text can't be the value, or null when it can. */
function typedProblem(type: StoryFactType, text: string): string | null {
  if (text === "") {
    return type === "NUMBER" ? "Type a number." : "Type what it is.";
  }
  const problem = factValueProblem(
    type,
    type === "NUMBER" ? Number(text) : text,
  );
  return problem && `This ${problem}.`;
}

/** One condition or outcome, with the controls that suit its fact's type. */
function FactUseRow<O extends FactOperator>({
  part,
  use,
  operators,
  onChange,
  onRemove,
  context,
}: {
  part: "conditions" | "outcomes";
  /** The value is null until the author gives a new one. */
  use: { fact: StoryFactRef; operator: O; value: StoryFactValue | null };
  operators: readonly O[];
  onChange: (change: { operator: O; value: StoryFactValue | null }) => void;
  onRemove: () => void;
  context: FactsContext;
}) {
  const { fact, operator, value } = use;
  const errorId = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const Icon = part === "conditions" ? Lock : Check;

  const save = () => {
    const text = (typed ?? "").trim();
    // A new row that was left empty waits for its value.
    if (typed === null || (text === "" && value === null)) return;
    const found = typedProblem(fact.type, text);
    setProblem(found);
    if (found) return;
    setTyped(null);
    const next = fact.type === "NUMBER" ? Number(text) : text;
    if (next !== value) onChange({ operator, value: next });
  };

  return (
    <div className="space-y-1.5 rounded-lg border px-2.5 py-2">
      <div className="flex items-start gap-1.5 text-[13px] leading-5">
        <Icon
          aria-hidden
          className="mt-1 size-3 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1 break-words">{fact.name}</span>
        <button
          type="button"
          aria-label={`Remove "${fact.name}"`}
          onClick={onRemove}
          className="-mr-1 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <X aria-hidden className="size-3" />
        </button>
      </div>
      {fact.type === "BOOLEAN" ? (
        <Select
          value={value === true ? "yes" : "no"}
          items={{ yes: "Yes", no: "No" }}
          onValueChange={(next) =>
            onChange({ operator, value: next === "yes" })
          }
        >
          <SelectTrigger size="sm" aria-label={`Value of "${fact.name}"`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="yes">Yes</SelectItem>
            <SelectItem value="no">No</SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          <Select
            value={operator}
            items={Object.fromEntries(
              operators.map((other) => [other, operatorWords(other)]),
            )}
            onValueChange={(next) => {
              const chosen = operators.find((other) => other === next);
              if (chosen) onChange({ operator: chosen, value });
            }}
            disabled={operators.length === 1}
          >
            <SelectTrigger size="sm" aria-label={`How "${fact.name}" compares`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {operators.map((other) => (
                <SelectItem key={other} value={other}>
                  {operatorWords(other)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            aria-label={`Value of "${fact.name}"`}
            aria-invalid={problem !== null || undefined}
            aria-describedby={problem ? errorId : undefined}
            inputMode={fact.type === "NUMBER" ? "decimal" : undefined}
            maxLength={FACT_LIMITS.text}
            className="h-7 min-w-16 flex-1 text-sm"
            autoFocus={value === null}
            value={typed ?? (value === null ? "" : factValueText(value))}
            onChange={(event) => setTyped(event.target.value)}
            onBlur={save}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              save();
            }}
          />
        </div>
      )}
      {problem && (
        <p id={errorId} role="alert" className="text-[13px] text-destructive">
          {problem}
        </p>
      )}
      <UsedElsewhere part={part} use={use} context={context} />
    </div>
  );
}

/** Asks what type a new fact has, and creates it. */
function NewFactForm({
  name: typedName,
  context,
  onCreated,
  onCancel,
}: {
  name: string;
  context: FactsContext;
  onCreated: (fact: StoryFact) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(typedName);
  const [type, setType] = useState<StoryFactType>("BOOLEAN");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      onCreated(await context.createFact({ name: name.trim(), type }));
    } catch (failure) {
      setError(failureMessage(failure, "add the fact"));
      setSaving(false);
    }
  };

  return (
    <form
      aria-label="New story fact"
      onSubmit={submit}
      className="space-y-2 rounded-lg border px-2.5 py-2"
    >
      <Input
        aria-label="Name of the new fact"
        value={name}
        maxLength={FACT_LIMITS.name}
        className="h-7 text-sm"
        onChange={(event) => setName(event.target.value)}
      />
      <Select
        value={type}
        items={FACT_TYPE_LABELS}
        onValueChange={(next) => next && setType(next)}
      >
        <SelectTrigger size="sm" aria-label="Type of the new fact">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {FACT_TYPES.map((other) => (
            <SelectItem key={other} value={other}>
              {FACT_TYPE_LABELS[other]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {error && (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-1.5">
        {/* The name was just typed, so Enter adds it. */}
        <Button
          type="submit"
          size="sm"
          autoFocus
          disabled={saving || !name.trim()}
        >
          {saving ? "Adding..." : "Add fact"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * A list of conditions or outcomes. The picker offers the world's facts, reads
 * typed words such as "Approval is at least 5", and creates a fact for a name
 * the world doesn't have yet.
 */
function FactUsesField<O extends FactOperator>({
  id,
  part,
  operators,
  startWith,
  value,
  onChange,
  readOnly,
  context,
}: FieldProps & {
  part: "conditions" | "outcomes";
  operators: OperatorsByType<O>;
  /** The operator that a new use starts with. */
  startWith: Readonly<Record<StoryFactType, O>>;
  value: readonly FactUse<O>[];
  onChange: (uses: FactUseInput<O>[]) => void;
}) {
  /** A number or text whose value the author hasn't given yet. */
  const [unfinished, setUnfinished] = useState<{
    fact: StoryFactRef;
    operator: O;
  } | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  // Creating a fact takes a request, and the list can change meanwhile.
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });

  if (readOnly) {
    return (
      <div className="min-w-0 space-y-1.5">
        {value.map((use, index) => (
          <div key={index} className="space-y-1">
            <FactChip
              kind={part === "conditions" ? "condition" : "outcome"}
              text={factPhrase(use)}
            />
            <UsedElsewhere part={part} use={use} context={context} />
          </div>
        ))}
      </div>
    );
  }

  const save = (uses: readonly FactUse<O>[]) =>
    latest.current.onChange(factInputs(uses));
  const add = (use: FactUse<O>) => {
    const uses = latest.current.value;
    const same = uses.some(
      ({ fact, operator, value: other }) =>
        fact.id === use.fact.id &&
        operator === use.operator &&
        other === use.value,
    );
    if (!same) save([...uses, use]);
  };
  const addFact = (fact: StoryFact) => {
    const operator = startWith[fact.type];
    if (fact.type === "BOOLEAN") add({ fact, operator, value: true });
    else setUnfinished({ fact, operator });
  };
  const addTyped = (words: string) => {
    const use = readTypedUse(context.facts, words, part, operators);
    if (use) return add(use);
    const name = newFactName(words);
    const fact = factNamed(context.facts, name);
    if (fact) addFact(fact);
    else setNewName(name);
  };
  const yesNoChosen = new Set(
    value.flatMap(({ fact }) => (fact.type === "BOOLEAN" ? [fact.id] : [])),
  );

  type Row = { fact: StoryFactRef; operator: O; value: StoryFactValue | null };
  // One list, so a row keeps its focus once its value is given.
  const rows: Row[] = [
    ...value,
    ...(unfinished ? [{ ...unfinished, value: null }] : []),
  ];
  const changeRow = (
    index: number,
    { fact }: Row,
    { operator, value: given }: { operator: O; value: StoryFactValue | null },
  ) => {
    if (given === null) {
      setUnfinished({ fact, operator });
    } else if (index === value.length) {
      setUnfinished(null);
      add({ fact, operator, value: given });
    } else {
      const changed = { fact, operator, value: given };
      save(value.map((other, at) => (at === index ? changed : other)));
    }
  };

  return (
    <div className="min-w-0 space-y-1.5">
      {rows.map((use, index) => (
        <FactUseRow
          key={`${index}-${use.fact.id}`}
          part={part}
          use={use}
          operators={operators[use.fact.type]}
          onChange={(change) => changeRow(index, use, change)}
          onRemove={() =>
            index === value.length
              ? setUnfinished(null)
              : save(value.filter((_, at) => at !== index))
          }
          context={context}
        />
      ))}
      {newName !== null && (
        <NewFactForm
          name={newName}
          context={context}
          onCreated={(fact) => {
            setNewName(null);
            addFact(fact);
          }}
          onCancel={() => setNewName(null)}
        />
      )}
      {!unfinished &&
        newName === null &&
        value.length < QUEST_LIMITS.phrases && (
          <Combobox
            id={id}
            options={context.facts
              .filter((fact) => !yesNoChosen.has(fact.id))
              .map((fact) => ({
                value: fact.id,
                label: fact.name,
                sublabel: FACT_TYPE_LABELS[fact.type],
              }))}
            value=""
            onValueChange={(factId) => {
              const fact = context.facts.find((other) => other.id === factId);
              if (fact) addFact(fact);
            }}
            placeholder={
              part === "conditions" ? "Add a condition" : "Add a change"
            }
            searchPlaceholder="Search or type a fact..."
            emptyMessage="No facts match."
            onCreate={addTyped}
            createLabel="Add"
            createNeedsQuery
            createOnEnter
            maxLength={FACT_LIMITS.name}
            disabled={!context.complete}
            className="-ml-2 h-7 w-auto border-transparent px-2 dark:bg-transparent [&>svg]:hidden"
          />
        )}
    </div>
  );
}
