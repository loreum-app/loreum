"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2, Plus, RefreshCw, Undo2 } from "lucide-react";
import { Button } from "@loreum/ui/button";
import { Label } from "@loreum/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@loreum/ui/select";
import { SignalPanel } from "@/components/signal-panel";
import { useAuth } from "@/lib/auth-context";
import { CURRENT_VERSION, generatorAt } from "@/lib/generators";
import {
  ADD_PARAM,
  generate,
  newResult,
  rerollPart,
  resultPath,
  toText,
  type Choices,
  type ResultPart,
} from "@/lib/generators/result";
import type { Generator } from "@/lib/generators/types";
import { AddToWorldDialog } from "./add-to-world-dialog";

/** How many earlier results a new line is kept different from. */
const REMEMBERED = 20;

interface GeneratorToolProps {
  slug: string;
  /** The result in the address, or a new one. */
  initial: Choices;
  /** The part "Add to a world" was pressed for before signing in. */
  initialAdd: string | null;
}

export function GeneratorTool({
  slug,
  initial,
  initialAdd,
}: GeneratorToolProps) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [choices, setChoices] = useState(initial);
  const [earlier, setEarlier] = useState<Choices[]>([]);
  // Unlike `earlier`, this keeps what was shown before going back.
  const [recent, setRecent] = useState<Choices[]>([]);
  const [announcement, setAnnouncement] = useState("");
  // A shared result keeps the word lists it was made from.
  const generator = generatorAt(slug, choices.version)!;
  const parts = generate(generator, choices);
  const path = resultPath(generator, choices);

  /** The key of the part being added; a whole result goes by its name. */
  const [adding, setAdding] = useState<string | null>(
    () => parts.find(({ part }) => part.key === initialAdd)?.part.key ?? null,
  );

  // The address always gives the result on screen, for sharing and reloading.
  useEffect(() => {
    window.history.replaceState(null, "", path);
  }, [path]);

  const show = (next: Choices, changed?: string) => {
    setEarlier((list) => [...list, choices]);
    setRecent((list) => [...list, choices].slice(-REMEMBERED));
    setChoices(next);
    announce(next, changed);
  };
  /** Reads out the line that changed, or the name of a new result. */
  const announce = (next: Choices, changed?: string) => {
    const lines = generate(generatorAt(slug, next.version)!, next);
    const line = lines.find(({ part }) => part.key === changed);
    if (line) setAnnouncement(`${line.part.label}: ${line.text}`);
    else if (generator.nameList)
      setAnnouncement(`New names: ${lines[0]!.text} and others`);
    else setAnnouncement(`New ${generator.noun}: ${lines[0]!.text}`);
  };
  const showNew = (options: Choices["options"]) =>
    show(
      newResult(generatorAt(slug)!, { version: CURRENT_VERSION, options }, [
        ...recent,
        choices,
      ]),
    );
  const goBack = () => {
    const last = earlier.at(-1);
    if (!last) return;
    setEarlier(earlier.slice(0, -1));
    setRecent((list) => [...list, choices].slice(-REMEMBERED));
    setChoices(last);
    setAnnouncement(
      `Back to ${generate(generatorAt(slug, last.version)!, last)[0]!.text}`,
    );
  };

  const add = (key: string) => {
    if (user) {
      setAdding(key);
      return;
    }
    const returnTo = `${path}&${ADD_PARAM}=${key}`;
    router.push(`/auth/signin?return_to=${encodeURIComponent(returnTo)}`);
  };

  const nameKey = parts[0]!.part.key;
  return (
    <div className="grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <div className="space-y-5 lg:sticky lg:top-24 lg:self-start">
        {generator.options.map((option) => (
          <div key={option.key} className="space-y-2">
            <Label htmlFor={`option-${option.key}`}>{option.label}</Label>
            <Select
              items={option.choices}
              value={choices.options[option.key]}
              onValueChange={(value) =>
                value && showNew({ ...choices.options, [option.key]: value })
              }
            >
              <SelectTrigger id={`option-${option.key}`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {option.choices.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ))}
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => showNew(choices.options)}>
            <RefreshCw aria-hidden />
            New {generator.noun}
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Go back to the previous result"
            title="Go back to the previous result"
            disabled={earlier.length === 0}
            onClick={goBack}
          >
            <Undo2 aria-hidden />
          </Button>
        </div>
      </div>

      <div>
        <SignalPanel label={generator.nameList ? "Names" : "Result"}>
          <Result
            generator={generator}
            parts={parts}
            onReroll={(key) =>
              show(rerollPart(generator, choices, key, recent), key)
            }
            onAdd={authLoading ? null : add}
          />
        </SignalPanel>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!generator.nameList && (
            <Button disabled={authLoading} onClick={() => add(nameKey)}>
              <Plus aria-hidden />
              Add to a world
            </Button>
          )}
          <CopyButton label="Copy text" icon={Copy} onOutcome={setAnnouncement}>
            {() => toText(generator, parts)}
          </CopyButton>
          <CopyButton
            label="Copy link"
            icon={Link2}
            onOutcome={setAnnouncement}
          >
            {() => window.location.origin + path}
          </CopyButton>
        </div>
        <p role="status" className="sr-only">
          {announcement}
        </p>
        {!user && !authLoading && (
          <p className="mt-3 text-sm text-muted-foreground">
            You need an account to add{" "}
            {generator.nameList ? "a name" : "a result"} to a world. After you
            sign in, you come back to this result.
          </p>
        )}
      </div>

      {user && adding && (
        <AddToWorldDialog
          key={`${path}:${adding}`}
          parts={
            generator.nameList
              ? parts.filter(({ part }) => part.key === adding)
              : parts
          }
          targets={generator.targets}
          open
          onOpenChange={(open) => !open && setAdding(null)}
        />
      )}
    </div>
  );
}

function Result({
  generator,
  parts,
  onReroll,
  onAdd,
}: {
  generator: Generator;
  parts: readonly ResultPart[];
  onReroll: (key: string) => void;
  /** Null until it is known whether anyone is signed in. */
  onAdd: ((key: string) => void) | null;
}) {
  if (generator.nameList) {
    return (
      <ul className="divide-y">
        {parts.map(({ part, text }) => (
          <li
            key={part.key}
            className="flex items-center gap-1 py-1.5 pl-4 pr-2"
          >
            <span className="flex-1 text-lg tracking-[-0.01em]">{text}</span>
            <RerollButton label={text} onClick={() => onReroll(part.key)} />
            <Button
              variant="ghost"
              size="icon"
              disabled={!onAdd}
              aria-label={`Add ${text} to a world`}
              title="Add to a world"
              onClick={() => onAdd?.(part.key)}
            >
              <Plus aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
    );
  }
  const [name, ...rest] = parts;
  return (
    <div>
      <div className="flex items-start gap-2 border-b py-4 pl-4 pr-2 sm:pl-6">
        <h2 className="flex-1 text-2xl tracking-[-0.03em] text-balance sm:text-3xl">
          {name!.text}
        </h2>
        <RerollButton
          label={name!.part.label}
          onClick={() => onReroll(name!.part.key)}
        />
      </div>
      <dl className="divide-y">
        {rest.map(({ part, text }) => (
          <div
            key={part.key}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 py-3 pl-4 pr-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:pl-6"
          >
            <dt className="text-sm text-muted-foreground sm:pt-1.5">
              {part.label}
            </dt>
            <dd className="contents">
              <span className="col-start-1 leading-relaxed sm:col-start-2 sm:pt-1">
                {text}
              </span>
              <span className="col-start-2 row-span-2 row-start-1 sm:col-start-3 sm:row-span-1">
                <RerollButton
                  label={part.label}
                  onClick={() => onReroll(part.key)}
                />
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function RerollButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Replace ${label}`}
      title={`Replace ${label}`}
      onClick={onClick}
    >
      <RefreshCw aria-hidden />
    </Button>
  );
}

function CopyButton({
  label,
  icon: Icon,
  onOutcome,
  children: text,
}: {
  label: string;
  icon: typeof Copy;
  /** Told whether it was copied, to read it out. */
  onOutcome: (outcome: string) => void;
  /** Read when the button is pressed. */
  children: () => string;
}) {
  const [state, setState] = useState<"ready" | "copied" | "failed">("ready");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setState("copied");
      onOutcome("Copied");
    } catch {
      setState("failed");
      onOutcome("Couldn't copy");
    }
    // Emptied so that copying again is read out again.
    setTimeout(() => {
      setState("ready");
      onOutcome("");
    }, 1600);
  };
  return (
    <Button variant="outline" onClick={copy}>
      {state === "copied" ? <Check aria-hidden /> : <Icon aria-hidden />}
      {state === "copied"
        ? "Copied"
        : state === "failed"
          ? "Couldn't copy"
          : label}
    </Button>
  );
}
