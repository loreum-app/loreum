"use client";

import { useEffect, useRef, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  Plus,
  Trash2,
} from "lucide-react";
import type { ConversationLine } from "@loreum/types";
import { Button } from "@loreum/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@loreum/ui/dropdown-menu";
import {
  besideLine,
  childrenOf,
  sectionsOf,
  stepAfter,
} from "@/lib/quests/conversations-tree";
import { cn } from "@/lib/utils";
import { useConversation, useTypedText } from "./editor-context";

/** What the lines outside any section are collapsed under. */
const START = "start";

const NAME_FIELD =
  "h-8 min-w-0 flex-1 rounded-md bg-transparent px-1.5 font-heading text-base font-semibold outline-none placeholder:font-normal placeholder:text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The parts of the conversation in order, each drawn by `children` from the
 * lines it starts with. Without sections there is only one part, and nothing
 * around it.
 */
export function Sections({
  children,
}: {
  children: (lines: readonly ConversationLine[], label: string) => ReactNode;
}) {
  const { snapshot, readOnly, pick, add, addSection } = useConversation();
  const { tree } = snapshot;
  const { openings, sections } = sectionsOf(tree);
  if (openings.length === 0 && sections.length === 0) return <NoLines />;
  return (
    <div className="space-y-4.5">
      {sections.length === 0 ? (
        <Lines lines={openings} label="Opening lines" draw={children} />
      ) : (
        openings.length > 0 && (
          <SectionFrame
            id={START}
            title={<StartName />}
            note="Starts here"
            label="Start"
          >
            <Lines lines={openings} label="Opening lines" draw={children} />
          </SectionFrame>
        )
      )}
      {sections.map((section, index) => {
        const lines = childrenOf(tree, section.id);
        const starts = index === 0 && openings.length === 0;
        const used = snapshot.lines.some((l) => l.goesToId === section.id);
        const label = section.text || "Unnamed section";
        return (
          <SectionFrame
            key={section.id}
            id={section.id}
            title={<SectionName section={section} />}
            note={
              starts ? "Starts here" : used ? null : "Nothing goes here yet"
            }
            label={label}
            menu={<SectionMenu section={section} label={label} />}
          >
            {lines.length > 0 ? (
              <Lines
                lines={lines}
                label={`Lines of ${label}`}
                draw={children}
              />
            ) : readOnly || pick ? (
              <p className="text-sm text-muted-foreground">
                This section has no lines yet.
              </p>
            ) : (
              <Button
                variant="outline"
                onClick={() => add("LINE", { parentId: section.id })}
              >
                <Plus />
                Write its first line
              </Button>
            )}
          </SectionFrame>
        );
      })}
      {!readOnly && !pick && (
        <Button variant="outline" onClick={addSection}>
          <Plus />
          Add section
        </Button>
      )}
    </div>
  );
}

function Lines({
  lines,
  label,
  draw,
}: {
  lines: readonly ConversationLine[];
  label: string;
  draw: (lines: readonly ConversationLine[], label: string) => ReactNode;
}) {
  return (
    <>
      {lines.length > 1 && (
        <p className="mb-3.5 text-sm text-muted-foreground">
          The first of these lines whose conditions hold is spoken.
        </p>
      )}
      {draw(lines, label)}
    </>
  );
}

function NoLines() {
  const { readOnly, add } = useConversation();
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-center">
      <p className="text-sm text-muted-foreground">
        This conversation has no lines yet.
      </p>
      {!readOnly && (
        <Button onClick={() => add("LINE", { parentId: null })}>
          Write the first line
        </Button>
      )}
    </div>
  );
}

function SectionFrame({
  id,
  label,
  title,
  note,
  menu,
  children,
}: {
  id: string;
  label: string;
  title: ReactNode;
  note: string | null;
  menu?: ReactNode;
  children: ReactNode;
}) {
  const { collapsed, toggleCollapsed } = useConversation();
  const closed = collapsed.has(id);
  const Chevron = closed ? ChevronRight : ChevronDown;
  return (
    <section aria-label={label} className="rounded-2xl border p-2.5 md:p-3.5">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={closed ? "Show this section" : "Collapse this section"}
          aria-expanded={!closed}
          onClick={() => toggleCollapsed(id)}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Chevron aria-hidden className="size-4" />
        </button>
        {title}
        {note && (
          <span className="shrink-0 text-[13px] text-muted-foreground">
            {note}
          </span>
        )}
        {menu}
      </div>
      {!closed && <div className="mt-3">{children}</div>}
    </section>
  );
}

function SectionName({ section }: { section: ConversationLine }) {
  const { editor, readOnly, pick, selectedId, focusRequest, select, add } =
    useConversation();
  const typed = useTypedText(editor, section.id);
  const ref = useRef<HTMLInputElement>(null);
  const selected = selectedId === section.id;
  useEffect(() => {
    if (selected && focusRequest > 0) ref.current?.focus();
  }, [selected, focusRequest]);
  if (readOnly || pick) {
    return (
      <h2 className="min-w-0 flex-1 px-1.5 text-base break-words">
        {section.text || "Unnamed section"}
      </h2>
    );
  }
  return (
    <input
      ref={ref}
      aria-label="Section name"
      placeholder="Name this section"
      value={typed?.text ?? section.text}
      onChange={(event) =>
        editor.type(section.id, { text: event.target.value })
      }
      onFocus={() => {
        if (!selected) select(section.id);
      }}
      onBlur={editor.flush}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        editor.leave();
        const step = stepAfter(editor.getSnapshot().tree, section.id);
        if (step?.kind === "go") select(step.lineId, { focus: true });
        else if (step) add(step.line, step.place);
      }}
      className={NAME_FIELD}
    />
  );
}

/** Naming the lines outside any section puts them into one. */
function StartName() {
  const { readOnly, pick, nameStart } = useConversation();
  if (readOnly || pick) {
    return <h2 className="min-w-0 flex-1 px-1.5 text-base">Start</h2>;
  }
  return (
    <input
      aria-label="Section name"
      placeholder="Start"
      onBlur={(event) => {
        const name = event.target.value.trim();
        if (name) nameStart(name);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.currentTarget.blur();
        }
      }}
      className={cn(NAME_FIELD, "placeholder:font-semibold")}
    />
  );
}

function SectionMenu({
  section,
  label,
}: {
  section: ConversationLine;
  label: string;
}) {
  const { snapshot, readOnly, pick, move, requestDelete } = useConversation();
  if (readOnly || pick) return null;
  const all = besideLine(snapshot.tree, section);
  const place = all.indexOf(section);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Actions for ${label}`}
            className="text-muted-foreground"
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {all.length > 1 && (
          <>
            <DropdownMenuItem
              disabled={place === 0}
              onClick={() => move(section.id, -1)}
            >
              <ArrowUp />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={place === all.length - 1}
              onClick={() => move(section.id, 1)}
            >
              <ArrowDown />
              Move down
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          variant="destructive"
          onClick={() => requestDelete(section.id)}
        >
          <Trash2 />
          Delete section
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
