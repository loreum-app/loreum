import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";

import { cn } from "./lib/utils";

/**
 * A file field holds the browser's own button, drawn here like a small
 * outline Button. A press anywhere in the field opens the file picker, so the
 * whole field has the pointer cursor and the button's hover color.
 */
const fileChooser =
  "cursor-pointer truncate py-0.5 pl-0.5 file:mr-2.5 file:inline-flex file:h-6.5 file:cursor-pointer file:items-center file:rounded-md file:border file:border-solid file:border-input file:bg-secondary file:px-2.5 file:text-sm file:font-medium file:text-secondary-foreground file:transition-colors hover:file:bg-secondary/80";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input-fill/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input-fill/30 dark:disabled:bg-input-fill/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        type === "file" && fileChooser,
        className,
      )}
      {...props}
    />
  );
}

export { Input };
