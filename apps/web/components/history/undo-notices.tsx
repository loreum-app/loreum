import { Button } from "@loreum/ui/button";

interface UndoNoticesProps {
  /** What the last undo or restore stopped sharing, one sentence each. */
  notices: string[];
  onDismiss: () => void;
}

/** Tells the person who undid or restored a change what they may want to share again. */
export function UndoNotices({ notices, onDismiss }: UndoNoticesProps) {
  return (
    <div role="status">
      {notices.length > 0 && (
        <div className="mb-3 flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm">
          <ul className="space-y-1">
            {notices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
          </ul>
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
