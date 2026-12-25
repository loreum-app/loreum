/*
 * How sources say that something is hidden from readers. What may be such a
 * mark and can't be understood is "unclear", which hides too and is listed in
 * the review: an author can open a record there, and can't take back what
 * players have read.
 */
export type Mark = "hidden" | "open" | "unclear";

const GM = "(?:gm|dm|game ?master|dungeon ?master)s?";

/** Small letters and digits, with one space between words. "isDraft" is two words. */
const plain = (words: string) =>
  words
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[^\p{L}\p{N}'✓✔]+/gu, " ")
    .trim();

const HIDDEN_PROPERTY = new RegExp(
  `^(?:(?:is ?)?(?:a )?(?:secrets?|hidden|private|drafts?|wip|work in progress|unpublished|spoilers?)|(?:for )?(?:the )?${GM}(?: ?only| eyes only)?|(?:for )?(?:the )?authors?(?: only| eyes only)|secrecy|hide(?: (?:from|for) players)?)$`,
);
const SHOWN_PROPERTY =
  /^(?:(?:dg )?publish(?:ed)?|share|(?:is ?)?(?:public|published|visible|shared)|shown?(?: to players)?|visible to players)$/;
const AUDIENCE_PROPERTY =
  /^(?:visibility|access|audience|privacy|sharing|permissions?|(?:visible|shown) to|shared with|(?:viewable|readable) by|who can (?:see|read)(?: (?:it|this))?)$/;
/** These say more than who can read: "Status: missing" is about a character. */
const STATE_PROPERTY =
  /^(?:(?:(?:note|article|page|publication|publishing|publish) )?(?:status|state)|stage|publication)$/;

const HIDDEN_VALUE = new RegExp(
  `^(?:secret|hidden|private|drafts?|wip|work in progress|unpublished|spoilers?|invisible|(?:for )?(?:the )?(?:${GM}|authors?|owner|me)(?: only| eyes only)?|only me|not (?:public|published|visible|shared))$`,
);
const OPEN_VALUE =
  /^(?:public|published|visible|open|shown|shared|everyone|everybody|anyone|all|players|(?:shown|visible) to players|not (?:a )?(?:secret|hidden|private|draft|spoiler))$/;
const NO = /^(?:false|no|n|0|off|none|)$/;
const YES = /^(?:true|yes|y|x|1|on|✓|✔)$/;
const MAY_HIDE = new RegExp(
  `(?:^| )(?:drafts?|wip|unpublished|private|secrets?|hidden|spoilers?|${GM})(?: |$)`,
);

/** Whether the property tells more than who can read, so that it can also be a fact. */
export const isStateProperty = (name: string) =>
  STATE_PROPERTY.test(plain(name));

/**
 * What a property such as `secret: true`, `publish: no`, or `status: draft`
 * says about its record, or null when it isn't about hiding.
 */
export function markOfProperty(name: string, value: string): Mark | null {
  const property = plain(name);
  const said = plain(value);
  if (HIDDEN_PROPERTY.test(property)) {
    if (NO.test(said) || OPEN_VALUE.test(said)) return "open";
    return YES.test(said) || HIDDEN_VALUE.test(said) ? "hidden" : "unclear";
  }
  const isShown = SHOWN_PROPERTY.test(property);
  if (isShown || AUDIENCE_PROPERTY.test(property)) {
    if (OPEN_VALUE.test(said) || (isShown && YES.test(said))) return "open";
    if (!value.trim()) return "unclear";
    return NO.test(said) || HIDDEN_VALUE.test(said) ? "hidden" : "unclear";
  }
  if (STATE_PROPERTY.test(property)) {
    if (HIDDEN_VALUE.test(said)) return "hidden";
    if (/^(?:public|published)$/.test(said)) return "open";
    return MAY_HIDE.test(said) ? "unclear" : null;
  }
  return null;
}

const HIDDEN_NAME = new RegExp(
  `^(?:(?:for )?(?:the )?${GM}(?:'s?)?|secrets?|hidden|private|spoilers?|drafts?|wip|unpublished|storyteller|authors?(?:'s?)?(?= (?:only|eyes only|notes?|secrets?)))(?: ?(?:only|eyes only|notes?|info|information|secrets?|seeds|truth|warning|ahead))*$`,
);
const MAY_BE_HIDDEN_NAME = new RegExp(
  `(?:^| )(?:secrets?|spoilers?|unpublished|${GM})(?:'s?)?(?: |$)`,
);

/**
 * What a heading, tag, folder, or kind of callout says about what it holds, or
 * null when it isn't about hiding. "status/draft" is read by its parts.
 */
export function markOfName(name: string): Exclude<Mark, "open"> | null {
  const parts = name
    .split("/")
    // Without the number that puts a folder in its place.
    .map((part) => plain(part).replace(/^[\d ]+(?=\p{L})/u, ""));
  if (parts.some((part) => HIDDEN_NAME.test(part))) return "hidden";
  return parts.some((part) => MAY_BE_HIDDEN_NAME.test(part)) ? "unclear" : null;
}
