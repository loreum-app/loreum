/*
 * How sources say that something is hidden from readers. What reads as such a
 * mark and can't be understood counts as hidden: an author can open a record
 * in the review, and can't take back what players have read.
 */

const plain = (word: string) =>
  word
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");

const HIDDEN =
  /^(?:(?:is )?(?:secret|hidden|private)|(?:for )?(?:the )?(?:gm|dm|game master|dungeon master|author)s?(?: only| eyes only)?|spoilers?)$/;
const SHOWN =
  /^(?:(?:dg )?publish(?:ed)?|(?:is )?(?:public|visible)|shown?(?: to players)?|visible to players)$/;
const NO = /^(?:false|no|n|0|off|none|-)$/;
const YES = /^(?:true|yes|y|x|1|on|✓|✔)$/;

/**
 * What a property such as `secret: true` or `publish: no` says about its
 * record, or null when the property isn't about hiding.
 */
export function hidesByProperty(name: string, value: string): boolean | null {
  const said = plain(value);
  if (HIDDEN.test(plain(name))) return said !== "" && !NO.test(said);
  if (SHOWN.test(plain(name))) return said !== "" && !YES.test(said);
  return null;
}

/** Whether a tag, folder, or kind of callout named `name` hides what it holds. */
export function hidesByName(name: string): boolean {
  return /^(?:secrets?|hidden|private|(?:gm|dm)(?: only)?)$/.test(
    plain(name).split("/")[0]!,
  );
}

/** Whether a heading says that the text under it is for authors only. */
export function hidesByHeading(heading: string): boolean {
  return /^(?:(?:for )?(?:the )?(?:gm|dm|game master|dungeon master)s?(?:'s?)?|secrets?|hidden|private|storyteller)(?: (?:only|notes?|info|information|secrets?|seeds|truth))*:?$/.test(
    plain(heading.replace(/[*_`]/g, "")),
  );
}
