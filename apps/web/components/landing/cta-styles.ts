import { buttonVariants } from "@loreum/ui/button";
import { cn } from "@/lib/utils";

// Kept out of the "use client" CTA module: a server component importing a
// value from a client module receives a client reference, not the string.

export const primaryCta = cn(
  buttonVariants({ size: "lg" }),
  "h-11 rounded-lg px-5 text-[0.95rem] shadow-[0_0_28px_-8px_var(--signal)]",
);

export const secondaryCta = cn(
  buttonVariants({ variant: "outline", size: "lg" }),
  "h-11 rounded-lg px-5 text-[0.95rem] bg-background/60 backdrop-blur",
);
