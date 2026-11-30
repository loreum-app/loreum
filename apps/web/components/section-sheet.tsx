"use client";

import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@loreum/ui/sheet";

/** Bottom sheet listing a page's sections on small screens. */
export function SectionSheet({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[70svh] overflow-y-auto p-5">
        <SheetHeader className="p-0">
          <SheetTitle>On this page</SheetTitle>
        </SheetHeader>
        <div className="mt-2">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
