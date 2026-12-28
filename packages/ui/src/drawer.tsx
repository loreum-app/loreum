"use client";

import * as React from "react";
import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";

import { cn } from "./lib/utils";

/**
 * A drawer that rises from the bottom and can rest at snap points: fractions
 * of the viewport's height (0 to 1), pixel values, or `px`/`rem` strings. It
 * is non-modal by default, so the page behind it stays usable; pass `modal`
 * to trap focus and block the page. For one that opens from the right, pass
 * `swipeDirection="right"`, no snap points, and `side="right"` on its content.
 */
function Drawer({ modal = false, ...props }: DrawerPrimitive.Root.Props) {
  return <DrawerPrimitive.Root data-slot="drawer" modal={modal} {...props} />;
}

/**
 * The drawer's popup inside its portal and viewport. The viewport fills the
 * screen by default; give `viewportClassName` and `container` to place the
 * drawer inside an element instead, where snap points are fractions of the
 * viewport's height. The viewport lets pointer events through, so only the
 * popup blocks the page behind it. An open drawer takes its place at once when
 * `side` changes, since it would otherwise slide there from the old one.
 */
function DrawerContent({
  className,
  children,
  container,
  viewportClassName,
  side = "bottom",
  ...props
}: DrawerPrimitive.Popup.Props & {
  side?: "bottom" | "right";
  container?: DrawerPrimitive.Portal.Props["container"];
  viewportClassName?: string;
}) {
  const [settledSide, setSettledSide] = React.useState(side);
  const changingSide = side !== settledSide;
  React.useEffect(() => {
    if (!changingSide) return;
    // Base UI measures the snap offset for the new side after the first
    // frame, so the transition waits for the second.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setSettledSide(side));
    });
    return () => cancelAnimationFrame(frame);
  }, [changingSide, side]);

  return (
    <DrawerPrimitive.Portal data-slot="drawer-portal" container={container}>
      <DrawerPrimitive.Viewport
        data-slot="drawer-viewport"
        className={cn(
          "pointer-events-none fixed inset-0 z-50 flex justify-end",
          side === "bottom" && "flex-col",
          viewportClassName,
        )}
      >
        <DrawerPrimitive.Popup
          data-slot="drawer-content"
          className={cn(
            "pointer-events-auto flex flex-col bg-popover text-sm text-popover-foreground shadow-lg",
            "transition-transform duration-300 ease-[cubic-bezier(0.2,0.7,0.2,1)] data-swiping:duration-0 motion-reduce:transition-none",
            // Base UI sets the snap offset and the swipe movement; the popup
            // starts and ends outside the viewport.
            side === "bottom"
              ? "rounded-t-xl border-t [transform:translateY(calc(var(--drawer-snap-point-offset,0px)+var(--drawer-swipe-movement-y,0px)))] data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)]"
              : "h-full border-l [transform:translateX(var(--drawer-swipe-movement-x,0px))] data-ending-style:[transform:translateX(100%)] data-starting-style:[transform:translateX(100%)]",
            changingSide && "transition-none",
            className,
          )}
          {...props}
        >
          {side === "bottom" && (
            <div
              aria-hidden
              data-slot="drawer-handle"
              className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-muted-foreground/40"
            />
          )}
          {children}
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn("flex items-center justify-between gap-2 px-4", className)}
      {...props}
    />
  );
}

function DrawerTitle({ className, ...props }: DrawerPrimitive.Title.Props) {
  return (
    <DrawerPrimitive.Title
      data-slot="drawer-title"
      className={cn("text-base font-medium text-foreground", className)}
      {...props}
    />
  );
}

export { Drawer, DrawerContent, DrawerHeader, DrawerTitle };
