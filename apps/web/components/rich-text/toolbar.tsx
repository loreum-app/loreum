"use client";

import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Brackets,
  Code,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link,
  List,
  ListOrdered,
  Lock,
  LockOpen,
  Minus,
  Redo2,
  SquareCode,
  Strikethrough,
  Table,
  TextQuote,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  canMakeSection,
  makeOrdinary,
  makeSection,
  selectedSection,
} from "./secret-sections";

interface Props {
  editor: Editor | null;
  mode: "rich" | "source";
  onToggleMode: () => void;
  onLink: () => void;
  onReference: () => void;
  /** Absent when this editor cannot upload images. */
  onImage?: () => void;
  /** Offers to make secret sections, in a field that can hold them. */
  secretSections?: boolean;
}

function ToolbarButton({
  label,
  shortcut,
  icon: Icon,
  active,
  disabled,
  onClick,
}: {
  label: string;
  shortcut?: string;
  icon: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-pressed={active === undefined ? undefined : active}
      disabled={disabled}
      // Keeps the editor's selection while the button is pressed.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cn(
        "inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-40",
        active && "bg-muted text-foreground",
      )}
    >
      <Icon className="size-4" />
    </button>
  );
}

function TextButton({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      {children}
    </button>
  );
}

const Divider = () => (
  <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />
);

/** Formatting controls for the rich text editor, with a Markdown source toggle. */
export function Toolbar({
  editor,
  mode,
  onToggleMode,
  onLink,
  onReference,
  onImage,
  secretSections = false,
}: Props) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            h1: e.isActive("heading", { level: 1 }),
            h2: e.isActive("heading", { level: 2 }),
            h3: e.isActive("heading", { level: 3 }),
            bold: e.isActive("bold"),
            italic: e.isActive("italic"),
            strike: e.isActive("strike"),
            code: e.isActive("code"),
            bulletList: e.isActive("bulletList"),
            orderedList: e.isActive("orderedList"),
            blockquote: e.isActive("blockquote"),
            codeBlock: e.isActive("codeBlock"),
            link: e.isActive("link") || e.isActive("reference"),
            table: e.isActive("table"),
            section: secretSections ? selectedSection(e.state) : null,
            canMakeSection: secretSections && canMakeSection(e.state),
            canUndo: e.can().undo(),
            canRedo: e.can().redo(),
          }
        : null,
  });

  const rich = mode === "rich" && editor !== null && state !== null;
  const run = (command: (e: Editor) => void) => () => {
    if (editor) command(editor);
  };

  return (
    <div className="border-b border-input-fill">
      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-0.5 px-1.5 py-1"
      >
        {rich && (
          <>
            <ToolbarButton
              label="Heading 1"
              icon={Heading1}
              shortcut="Ctrl+Alt+1"
              active={state.h1}
              onClick={run((e) =>
                e.chain().focus().toggleHeading({ level: 1 }).run(),
              )}
            />
            <ToolbarButton
              label="Heading 2"
              icon={Heading2}
              shortcut="Ctrl+Alt+2"
              active={state.h2}
              onClick={run((e) =>
                e.chain().focus().toggleHeading({ level: 2 }).run(),
              )}
            />
            <ToolbarButton
              label="Heading 3"
              icon={Heading3}
              shortcut="Ctrl+Alt+3"
              active={state.h3}
              onClick={run((e) =>
                e.chain().focus().toggleHeading({ level: 3 }).run(),
              )}
            />
            <Divider />
            <ToolbarButton
              label="Bold"
              icon={Bold}
              shortcut="Ctrl+B"
              active={state.bold}
              onClick={run((e) => e.chain().focus().toggleBold().run())}
            />
            <ToolbarButton
              label="Italic"
              icon={Italic}
              shortcut="Ctrl+I"
              active={state.italic}
              onClick={run((e) => e.chain().focus().toggleItalic().run())}
            />
            <ToolbarButton
              label="Strikethrough"
              icon={Strikethrough}
              shortcut="Ctrl+Shift+S"
              active={state.strike}
              onClick={run((e) => e.chain().focus().toggleStrike().run())}
            />
            <ToolbarButton
              label="Inline code"
              icon={Code}
              shortcut="Ctrl+E"
              active={state.code}
              onClick={run((e) => e.chain().focus().toggleCode().run())}
            />
            <Divider />
            <ToolbarButton
              label="Bulleted list"
              icon={List}
              shortcut="Ctrl+Shift+8"
              active={state.bulletList}
              onClick={run((e) => e.chain().focus().toggleBulletList().run())}
            />
            <ToolbarButton
              label="Numbered list"
              icon={ListOrdered}
              shortcut="Ctrl+Shift+7"
              active={state.orderedList}
              onClick={run((e) => e.chain().focus().toggleOrderedList().run())}
            />
            <ToolbarButton
              label="Quote"
              icon={TextQuote}
              shortcut="Ctrl+Shift+B"
              active={state.blockquote}
              onClick={run((e) => e.chain().focus().toggleBlockquote().run())}
            />
            <ToolbarButton
              label="Code block"
              icon={SquareCode}
              shortcut="Ctrl+Alt+C"
              active={state.codeBlock}
              onClick={run((e) => e.chain().focus().toggleCodeBlock().run())}
            />
            <ToolbarButton
              label="Horizontal rule"
              icon={Minus}
              onClick={run((e) => e.chain().focus().setHorizontalRule().run())}
            />
            <Divider />
            <ToolbarButton
              label="Link"
              icon={Link}
              shortcut="Ctrl+K"
              active={state.link}
              onClick={onLink}
            />
            <ToolbarButton
              label="Link to a record"
              icon={Brackets}
              shortcut="[["
              onClick={onReference}
            />
            {onImage && (
              <ToolbarButton label="Image" icon={ImagePlus} onClick={onImage} />
            )}
            <ToolbarButton
              label="Table"
              icon={Table}
              active={state.table}
              onClick={run((e) =>
                e
                  .chain()
                  .focus()
                  .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                  .run(),
              )}
              disabled={state.table}
            />
            {secretSections &&
              (state.section === null ? (
                <ToolbarButton
                  label="Make secret section"
                  icon={Lock}
                  disabled={!state.canMakeSection}
                  onClick={run((e) => {
                    const tr = makeSection(e.state);
                    if (tr) e.view.dispatch(tr);
                    e.view.focus();
                  })}
                />
              ) : (
                <ToolbarButton
                  label="Make ordinary text"
                  icon={LockOpen}
                  onClick={run((e) => {
                    const section = selectedSection(e.state);
                    if (section !== null)
                      e.view.dispatch(makeOrdinary(e.state, section));
                    e.view.focus();
                  })}
                />
              ))}
            <Divider />
            <ToolbarButton
              label="Undo"
              icon={Undo2}
              shortcut="Ctrl+Z"
              disabled={!state.canUndo}
              onClick={run((e) => e.chain().focus().undo().run())}
            />
            <ToolbarButton
              label="Redo"
              icon={Redo2}
              shortcut="Ctrl+Shift+Z"
              disabled={!state.canRedo}
              onClick={run((e) => e.chain().focus().redo().run())}
            />
          </>
        )}
        <button
          type="button"
          aria-pressed={mode === "source"}
          title="Show and edit the Markdown text"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onToggleMode}
          className={cn(
            "ml-auto rounded-md px-2 py-1 font-mono text-[0.6875rem] tracking-wide text-muted-foreground uppercase transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
            mode === "source" && "bg-muted text-foreground",
          )}
        >
          Markdown
        </button>
      </div>
      {rich && state.table && (
        <div
          role="toolbar"
          aria-label="Table"
          className="flex flex-wrap items-center gap-0.5 border-t border-input-fill px-1.5 py-1"
        >
          <TextButton
            onClick={run((e) => e.chain().focus().addRowAfter().run())}
          >
            Add row
          </TextButton>
          <TextButton
            onClick={run((e) => e.chain().focus().addColumnAfter().run())}
          >
            Add column
          </TextButton>
          <TextButton onClick={run((e) => e.chain().focus().deleteRow().run())}>
            Delete row
          </TextButton>
          <TextButton
            onClick={run((e) => e.chain().focus().deleteColumn().run())}
          >
            Delete column
          </TextButton>
          <TextButton
            onClick={run((e) => e.chain().focus().deleteTable().run())}
          >
            Delete table
          </TextButton>
        </div>
      )}
    </div>
  );
}
