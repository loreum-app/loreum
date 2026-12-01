"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "@/lib/utils";

/** Widest a panel at the caret gets; a narrower editor gives its own width. */
const PANEL_WIDTH = 384;

/** The width for a panel opened in an editor of the given element. */
export function caretPanelWidth(editorElement: HTMLElement | null): number {
  return Math.min(
    PANEL_WIDTH,
    editorElement?.getBoundingClientRect().width ?? PANEL_WIDTH,
  );
}

/**
 * A panel opened at a position in the editor's text, such as the `[[` menu
 * or the link panel.
 *
 * It is portalled and positioned by Base UI, so the page's scroll area can't
 * clip it, it flips above the caret when there's too little room below, and
 * it follows the caret while the page scrolls. A Base UI portal also keeps
 * working inside a dialog, whose focus trap would block a plain portal.
 *
 * The editor owns opening and closing: the panel is shown while it is
 * mounted, and Base UI's own dismissal is ignored.
 */
export function CaretPanel({
  caretRect,
  scrollElement,
  width,
  label,
  panelRef,
  className,
  onMouseDown,
  onKeyDown,
  children,
}: {
  /** The caret's rectangle in the viewport, read again whenever the panel is placed. */
  caretRect: () => DOMRect;
  /** An element in the text, whose scroll parents move the panel. */
  scrollElement: HTMLElement | null;
  /** From caretPanelWidth, measured when the panel opens. */
  width: number;
  label: string;
  panelRef?: React.Ref<HTMLDivElement>;
  className?: string;
  onMouseDown?: React.MouseEventHandler<HTMLDivElement>;
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
  children: React.ReactNode;
}) {
  return (
    <PopoverPrimitive.Root open modal={false}>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          anchor={{
            getBoundingClientRect: caretRect,
            contextElement: scrollElement ?? undefined,
          }}
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={12}
          className="isolate z-50"
        >
          <PopoverPrimitive.Popup
            ref={panelRef}
            aria-label={label}
            // Focus stays in the text; the editor moves it when it should.
            initialFocus={false}
            finalFocus={false}
            style={{ width }}
            className={cn(
              "flex max-h-(--available-height) max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border bg-popover text-sm text-popover-foreground shadow-lg outline-hidden",
              className,
            )}
            onMouseDown={onMouseDown}
            onKeyDown={onKeyDown}
          >
            {children}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
