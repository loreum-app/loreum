import type { Plan } from "@loreum/types";
import { planName } from "@/lib/billing";
import { cn } from "@/lib/utils";

/** A quiet mark of the paid plan an account has. Free has none. */
export function PlanBadge({
  plan,
  className,
}: {
  plan: Plan | undefined;
  className?: string;
}) {
  if (!plan || plan === "FREE") return null;
  return (
    <span
      className={cn(
        "rounded-full border border-signal/50 px-2 py-px text-[10px] font-medium uppercase tracking-wider text-foreground",
        className,
      )}
    >
      {planName(plan)}
    </span>
  );
}
