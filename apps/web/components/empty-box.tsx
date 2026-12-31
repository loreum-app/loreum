import type { LucideIcon } from "lucide-react";

/**
 * The dashed box a page or section shows while it has nothing in it. Pages
 * rendered on the server use this one, because an icon can't be passed from
 * them to a client component such as EmptyList.
 */
export function EmptyBox({
  icon: Icon,
  iconColor,
  title,
  hint,
  action,
}: {
  icon?: LucideIcon;
  iconColor?: string | null;
  title: string;
  hint?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center">
      {Icon && (
        <Icon
          aria-hidden
          className="mb-4 size-9 text-muted-foreground"
          style={iconColor ? { color: iconColor } : undefined}
        />
      )}
      <p className="max-w-md font-medium text-balance">{title}</p>
      {hint && (
        <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
          {hint}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
