import type { ReactNode } from "react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@loreum/ui/collapsible";
import { ChevronRight } from "lucide-react";

/** One name of a list, which opens to its places. */
export function NameRow({
  name,
  record,
  note,
  children,
}: {
  name: string;
  /** The record it is a name of, where the list says so. */
  record?: string;
  note: ReactNode;
  children: ReactNode;
}) {
  return (
    <li>
      <Collapsible>
        <CollapsibleTrigger className="group flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50">
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-data-panel-open:rotate-90"
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{name}</span>
            {record && (
              <span className="block truncate text-xs text-muted-foreground">
                {record}
              </span>
            )}
          </span>
          {note && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {note}
            </span>
          )}
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 border-t px-4 py-4">
          {children}
        </CollapsibleContent>
      </Collapsible>
    </li>
  );
}
