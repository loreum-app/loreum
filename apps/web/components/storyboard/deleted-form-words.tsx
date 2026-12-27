"use client";

import { Button } from "@loreum/ui/button";

/** What someone wrote in a form of a row that someone else deleted. */
export function DeletedFormWords({
  note,
  words,
  onClose,
}: {
  note: string;
  words: string[];
  onClose: () => void;
}) {
  return (
    <div className="mb-4 space-y-3 rounded-lg border border-signal/60 bg-signal/10 p-3 text-sm">
      <p role="alert">{note}</p>
      {words
        .filter((text) => text.trim() !== "")
        .map((text, index) => (
          <p
            key={index}
            className="rounded-md border bg-background px-2 py-1.5 break-words whitespace-pre-wrap"
          >
            {text}
          </p>
        ))}
      <Button type="button" size="sm" variant="outline" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}
