import { cn } from "@/lib/utils";

const WIDTHS = {
  /** Lists, records, and dashboards. */
  standard: "max-w-6xl",
  /** Forms and text to read. */
  narrow: "max-w-4xl",
};

/**
 * The centered column of a signed-in page, with its width and padding. In a
 * world, the layouts of the route groups (standard), (narrow), and (settings)
 * put every page of their folder in one, its loading and error states
 * included. A page in (full), or outside a world, uses it itself.
 *
 * A child marked `data-fill-height` gets the height of the window to divide
 * up, so its parts can scroll on their own.
 */
export function PageContainer({
  width = "standard",
  children,
}: {
  width?: keyof typeof WIDTHS;
  children: React.ReactNode;
}) {
  return (
    <div
      data-page-container={width}
      className={cn(
        "mx-auto w-full px-4 py-8 has-data-fill-height:h-full sm:px-6 sm:py-10",
        // On the way to another page Next scrolls to its first element, which
        // would leave the padding above it out of view.
        "*:scroll-mt-8 sm:*:scroll-mt-10",
        WIDTHS[width],
      )}
    >
      {children}
    </div>
  );
}
