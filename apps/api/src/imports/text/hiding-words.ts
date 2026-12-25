/*
 * How sources say that something is hidden from readers, in English, German,
 * French, Spanish, Italian, and Portuguese. What may be such a mark and can't
 * be understood is "unclear", which hides too and is listed in the review: an
 * author can open a record there, and can't take back what players have read.
 */
export type Mark = "hidden" | "open" | "unclear";

/** The person who runs a tabletop game. */
const GM =
  "(?:gm|dm|sl|mj|game ?master|dungeon ?master|spielleiter(?:in)?|spielleitung|meneur|maitre d[eu] jeu|director de juego|mestre de jogo)s?";
/** Other words for that person, which mean many other things on their own. */
const GM_IN_PHRASES =
  "(?:keeper|referee|storyteller|master|meister|narrateur|narrador|narratore|mestre|dj)s?";
const PLAYERS = "(?:the )?(?:players?|pcs?|party)";

/** Written without accents, as `plain` does. Without the German "privates", an English word too. */
const HIDING = [
  "secrets?|hidden|private|confidential|drafts?|wip|work in progress|unpublished|unrevealed|spoilers?",
  "geheim(?:e[nrs]?|nis(?:se)?)?|versteckt(?:e[nrs]?)?|verborgen(?:e[nrs]?)?|privat(?:e[nr]?)?|vertraulich|entwurfe?|(?:un|nicht )veroffentlicht(?:e[nrs]?)?",
  "secretes?|cachees?|privee?s?|brouillons?|confidentiel(?:le)?s?|non publiee?s?",
  "secret[oa]s?|ocult[oa]s?|escondid[oa]s?|privad[oa]s?|borrador(?:es)?|confidencia(?:l|les|is)|(?:no|nao) publicad[oa]s?",
  "segret[oiae]|nascost[oiae]|privat[oiae]|riservat[oiae]|bozz[ae]|non pubblicat[oiae]",
  "segredos?|rascunhos?",
].join("|");
/** "Only for the GM" and "notes of the GM", as each language orders the words. */
const FOR_GM = `(?:only|nur|solo|so|somente|apenas|seulement|reserve a|(?:notas?|notes?|notiz(?:en)?|infos?|informationen|appunti|secretos?|secrets?|segreti|segredos|geheimnisse))(?: (?:for|of|fur|von|de|du|do|del|della|dello|des|der|pour|para|per))?(?: (?:the|den|die|der|le|la|el|il|lo|o))? (?:${GM}|${GM_IN_PHRASES})`;
const NOT_FOR_PLAYERS = `(?:not for|hidden from|hide from|secret from|unknown to|not known to|not visible to) ${PLAYERS}`;

/** Small letters without accents, and digits, with one space between words. "isDraft" is two words. */
const plain = (words: string) =>
  words
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .normalize("NFC")
    // Without its accent it would be the English word.
    .replace(/caché(?=s?(?!\p{L}))/gu, "cachee")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll("’", "'")
    .replace(/[^\p{L}\p{N}'✓✔]+/gu, " ")
    .trim();

const HIDDEN_PROPERTY = new RegExp(
  `^(?:(?:is ?)?(?:a )?(?:${HIDING}|cache)|(?:for )?(?:the )?${GM}(?: ?only| eyes only)?|${FOR_GM}|(?:for )?(?:the )?(?:authors?|${GM_IN_PHRASES})(?: only| eyes only)|secrecy|hide(?: (?:from|for) ${PLAYERS})?|(?:is )?${NOT_FOR_PLAYERS}|not (?:known|shown|visible|revealed|shared))$`,
);
const SHOWN_PROPERTY = new RegExp(
  `^(?:(?:dg )?publish(?:ed)?|share|(?:is ?)?(?:public|published|visible|shared|revealed)|shown?|(?:is )?(?:known|shown?|visible|revealed|shared|open)(?: (?:to|by|with))? ${PLAYERS}|players? (?:visible|visibility|known|knows?|facing|safe|can see(?: (?:it|this))?)|(?:ist )?(?:veroffentlicht|offentlich|sichtbar)|publi(?:ee?|que)|public[oa]|publicad[oa]|visivel|pubblic[oa]|pubblicat[oa]|visibile)$`,
);
const AUDIENCE_PROPERTY =
  /^(?:visibility|access|audience|privacy|sharing|permissions?|(?:visible|shown) to|shared with|(?:viewable|readable) by|who can (?:see|read)(?: (?:it|this))?|sichtbarkeit|visibilite|visibilidade?|visibilita)$/;
/** These say more than who can read: "Status: missing" is about a character. */
const STATE_PROPERTY =
  /^(?:(?:(?:note|article|page|publication|publishing|publish) )?(?:status|state)|stage|publication|statut|etat|estado|stato)$/;

const HIDDEN_VALUE = new RegExp(
  `^(?:${HIDING}|invisible|(?:for )?(?:the )?(?:${GM}|${GM_IN_PHRASES}|authors?|owner|me)(?: only| eyes only)?|${FOR_GM}|${NOT_FOR_PLAYERS}|only me|not (?:public|published|visible|shared|revealed))$`,
);
const PUBLISHED =
  "public|published|offentlich|veroffentlicht|publiee?|publique|publicad[oa]|public[oa]|pubblic[oa]|pubblicat[oa]";
const OPEN_VALUE = new RegExp(
  `^(?:${PUBLISHED}|visible|open|shown|shared|revealed|everyone|everybody|anyone|all|players|(?:shown|visible) to players|not (?:a )?(?:secret|hidden|private|draft|spoiler))$`,
);
const PUBLISHED_VALUE = new RegExp(`^(?:${PUBLISHED})$`);
const NO = /^(?:false|no|n|0|off|none|nein|non|nao|falsch|faux|falso|)$/;
const YES =
  /^(?:true|yes|y|x|1|on|✓|✔|ja|oui|si|sim|wahr|vrai|verdadero|verdadeiro|vero)$/;
const MAY_HIDE = new RegExp(`(?:^| )(?:${HIDING}|${GM})(?: |$)`);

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
    if (PUBLISHED_VALUE.test(said)) return "open";
    return MAY_HIDE.test(said) ? "unclear" : null;
  }
  return null;
}

const ABOUT =
  "only|eyes only|notes?|info|information|secrets?|seeds|truth|warning|ahead|notiz(?:en)?|infos|informationen|wissen|geheimnisse";
const HIDDEN_NAME = new RegExp(
  `^(?:(?:(?:for )?(?:the )?${GM}(?:'s?)?|${HIDING}|storyteller|referee|ooc|out of character|(?:the )?(?:authors?|${GM_IN_PHRASES})(?:'s?)?(?= ?(?:${ABOUT})))(?: ?(?:${ABOUT}))*|${FOR_GM}|${NOT_FOR_PLAYERS}(?: .*)?|.*players (?:don't|do not|shouldn't|should not|mustn't|must not) (?:know|see).*)$`,
);
const MAY_BE_HIDDEN_NAME = new RegExp(
  `(?:^| )(?:secret[eoa]?s?|segret[oiae]|segredos?|geheim\\p{L}*|spoilers?|unpublished|${GM})(?:'s?)?(?: |$)`,
  "u",
);
/** Also the initials of a character. */
const MAY_BE_GM = /^(?:sl|mj)$/;

/** Nothing but one hiding word, which can also be the name of something. */
const HIDING_WORD = new RegExp(
  `^(?:(?:the )?${GM}|${HIDING}|storyteller|referee|ooc|out of character)$`,
);

const isHidingName = (words: string) =>
  HIDDEN_NAME.test(words) && !MAY_BE_GM.test(words);

/** "status/draft" is read by its parts. */
const partsOfName = (name: string) =>
  name
    .split("/")
    // Without the number that puts a folder in its place.
    .map((part) => plain(part).replace(/^[\d ]+(?=\p{L})/u, ""));

/** Whether a tag or category is only a mark, which readers mustn't see either. */
export const isOnlyMark = (name: string) =>
  partsOfName(name).some(isHidingName);

/**
 * What a heading, tag, folder, or kind of callout says about what it holds, or
 * null when it isn't about hiding. One hiding word is "unclear": "Referee" can
 * be the notes of the person who runs the game, or a character.
 */
export function markOfName(name: string): Exclude<Mark, "open"> | null {
  const parts = partsOfName(name);
  const hiding = parts.filter(isHidingName);
  if (hiding.length) {
    return hiding.every((part) => HIDING_WORD.test(part))
      ? "unclear"
      : "hidden";
  }
  return parts.some(
    (part) => MAY_BE_GM.test(part) || MAY_BE_HIDDEN_NAME.test(part),
  )
    ? "unclear"
    : null;
}

/** The same for a heading or box, where "Keeper" can be the person who runs the game. */
export function markOfHeading(words: string): Exclude<Mark, "open"> | null {
  return (
    markOfName(words) ??
    (/^(?:the )?keeper$/.test(plain(words)) ? "unclear" : null)
  );
}

/**
 * What the name of a file or record says about it: "The hatch (draft)" or
 * "GM - The hatch". A secret in the middle of a name, such as "The Secret
 * Door", says nothing. A name that is only one hiding word is "unclear".
 */
export function markOfTitle(title: string): Exclude<Mark, "open"> | null {
  if (HIDING_WORD.test(plain(title)) && isHidingName(plain(title))) {
    return "unclear";
  }
  const inBrackets = /[([{]([^()[\]{}]{1,60})[)\]}]/g;
  const parts = [
    ...[...title.matchAll(inBrackets)].map((match) => match[1]!),
    ...title.replace(inBrackets, " - ").split(/ [-–—|]+ |: |[.|]|__+/),
  ].filter((part) => part.trim());
  if (parts.some((part) => isHidingName(plain(part)))) return "hidden";
  if (parts.length > 1 && parts.some((part) => MAY_BE_GM.test(plain(part)))) {
    return "unclear";
  }
  // "hatch_secret" and "gm-hatch".
  const ends = /^([^\s_-]+)[_-].*[_-]([^\s_-]+)$|^([^\s_-]+)[_-]([^\s_-]+)$/
    .exec(title.trim())
    ?.slice(1);
  return ends?.some((end) => end && HIDDEN_NAME.test(plain(end)))
    ? "unclear"
    : null;
}
