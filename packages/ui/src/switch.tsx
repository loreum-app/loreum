"use client";

import { Switch as SwitchPrimitive } from "@base-ui/react/switch";

import { cn } from "./lib/utils";

function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
  // The unchecked track fill alone is too faint against the page, so an
  // --input outline marks the control; a focused switch keeps the ring border.
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer relative inline-flex h-[18.4px] w-8 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-all outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-unchecked:bg-input-fill not-focus-visible:data-unchecked:border-input data-disabled:cursor-not-allowed data-disabled:opacity-50 dark:data-unchecked:bg-input-fill/80",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-4 rounded-full bg-background ring-0 transition-transform data-checked:translate-x-[calc(100%-2px)] data-unchecked:translate-x-0 dark:data-checked:bg-primary-foreground dark:data-unchecked:bg-foreground"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
