import { cn } from "@/lib/utils";

/**
 * The Loreum logomark and wordmark. The mark is a transparent mask of the
 * logomark, painted with currentColor so it follows the theme's text colour.
 */
export function Logo({
  size = "md",
  className,
}: {
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <span
        aria-hidden
        className={cn(
          "bg-current [mask:url(/loreum-mark.svg)_center/contain_no-repeat]",
          size === "sm" ? "size-5" : "size-6",
        )}
      />
      <span
        className={cn(
          "font-display font-semibold tracking-[-0.02em]",
          size === "sm" ? "text-[0.95rem]" : "text-lg",
        )}
      >
        Loreum
      </span>
    </span>
  );
}
