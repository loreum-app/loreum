"use client";

import type { ConversationLine } from "@loreum/types";
import { Combobox } from "@loreum/ui/combobox";
import { useConversation } from "./editor-context";

/** Who says a line: a character of the world, or the narrator for none. */
export function SpeakerField({
  id,
  line,
  className,
}: {
  id?: string;
  line: ConversationLine;
  className?: string;
}) {
  const { editor, characters, createCharacter } = useConversation();
  const { speaker } = line;
  const setSpeaker = (speakerId: string) =>
    editor.update(line.id, { speakerId: speakerId || null });
  // The speaker may be missing from the list while it loads.
  const listed = characters.some((character) => character.id === speaker?.id);
  const people = speaker && !listed ? [speaker, ...characters] : characters;
  return (
    <Combobox
      id={id}
      className={className}
      options={people.map((person) => ({
        value: person.id,
        label: person.name,
        sublabel: characters.find((c) => c.id === person.id)?.customType?.name,
      }))}
      value={speaker?.id ?? ""}
      onValueChange={setSpeaker}
      placeholder="Narrator"
      searchPlaceholder="Search characters..."
      emptyMessage="No characters found."
      clearLabel="Narrator, no character"
      createLabel="New character"
      onCreate={(name) => createCharacter(name, setSpeaker)}
    />
  );
}
