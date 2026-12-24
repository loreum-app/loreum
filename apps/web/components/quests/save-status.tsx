/**
 * Says that an editor without a Save button saves by itself, and when a
 * change is on its way. UnsavedChanges reports the ones that failed.
 */
export function SaveStatus({ saving }: { saving: boolean }) {
  return (
    <span className="shrink-0 px-1.5 text-xs text-muted-foreground">
      {saving ? "Saving..." : "Saves automatically"}
    </span>
  );
}
