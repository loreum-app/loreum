import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NameFinder,
  placeContext,
  sentenceAround,
  type SearchedName,
} from "./unlinked-names";

/** Names of people unless given with `thing: true`. */
const names = (...list: (string | SearchedName)[]): SearchedName[] =>
  list.map((name) =>
    typeof name === "string" ? { id: name, name, thing: false } : name,
  );
const thing = (name: string): SearchedName => ({ id: name, name, thing: true });

/** Each place as "words -> name", with "?" for a less sure one. */
const places = (text: string, ...list: (string | SearchedName)[]) =>
  new NameFinder(names(...list))
    .find(text)
    .map(
      ({ start, end, sure, names: found }) =>
        `${text.slice(start, end)} -> ${found.map((n) => n.name).join(" or ")}${sure ? "" : "?"}`,
    );

test("finds a name wherever it is a whole word", () => {
  assert.deepEqual(
    places(
      "Ilsa met Bram. (Ilsa) *Ilsa*, _Ilsa_ and Ilsander.",
      "Ilsa",
      "Bram",
    ),
    ["Ilsa -> Ilsa", "Bram -> Bram", ...Array(3).fill("Ilsa -> Ilsa")],
  );
});

test("prefers the longest name and finds nothing inside it", () => {
  assert.deepEqual(
    places(
      "Ilsa Vane of House Vane met Ilsa.",
      "Ilsa",
      "Ilsa Vane",
      "Vane",
      "House Vane",
    ),
    ["Ilsa Vane -> Ilsa Vane", "House Vane -> House Vane", "Ilsa -> Ilsa"],
  );
});

test("gives every record with the name when several have it", () => {
  assert.deepEqual(
    places(
      "They reached Saltmere.",
      { id: "a", name: "Saltmere", thing: false },
      { id: "b", name: "saltmere", thing: true },
    ),
    ["Saltmere -> Saltmere or saltmere"],
  );
});

test("reads past a name that is the whole of a title", () => {
  const finder = new NameFinder(
    names(
      "The Fall of Vane Manor",
      "Fall",
      "Vane",
      "Vane Manor",
      "落日之城",
      "落日",
    ),
  );
  const found = (text: string, isTitle: boolean) =>
    finder
      .find(text, { isTitle })
      .map(({ start, end }) => text.slice(start, end));

  assert.deepEqual(found("The Fall of Vane Manor", true), [
    "Fall",
    "Vane Manor",
  ]);
  assert.deepEqual(found("The Fall of Vane Manor", false), [
    "The Fall of Vane Manor",
  ]);
  assert.deepEqual(found("落日之城", true), ["落日"]);
});

test("leaves a possessive ending out of the place", () => {
  assert.deepEqual(
    places("Ilsa's boat, Ilsa’s oar, James' hat.", "Ilsa", "James"),
    ["Ilsa -> Ilsa", "Ilsa -> Ilsa", "James -> James"],
  );
});

test("finds the plural of a thing, less surely for one word or a person", () => {
  assert.deepEqual(
    places(
      "Ember Hounds and Harbor Witches and Sea Harpies. The Marrows. Grelks.",
      thing("Ember Hound"),
      thing("Harbor Witch"),
      thing("Sea Harpy"),
      "Marrow",
      thing("Grelk"),
    ),
    [
      "Ember Hounds -> Ember Hound",
      "Harbor Witches -> Harbor Witch",
      "Sea Harpies -> Sea Harpy",
      "Marrows -> Marrow?",
      "Grelks -> Grelk?",
    ],
  );
});

test("prefers a record that has the plural as its name", () => {
  assert.deepEqual(
    places("The Grelks came.", thing("Grelk"), thing("Grelks")),
    ["Grelks -> Grelks"],
  );
});

test("is less sure of a common word, and skips it in lower case", () => {
  assert.deepEqual(
    places(
      "Will you hope? Then Hope and Will left. The Order gave the order.",
      "Will",
      "Hope",
      "The Order",
    ),
    [
      "Will -> Will?",
      "Hope -> Hope?",
      "Will -> Will?",
      "The Order -> The Order?",
    ],
  );
});

test("is less sure of a name written in lower case", () => {
  assert.deepEqual(
    places("the salt council and a grelk", "The Salt Council", "Grelk"),
    ["the salt council -> The Salt Council?", "grelk -> Grelk?"],
  );
});

test("finds a name in capitals and one that has none", () => {
  assert.deepEqual(
    places("ILSA VANE saw eel-lantern.", "Ilsa Vane", "eel-lantern"),
    ["ILSA VANE -> Ilsa Vane", "eel-lantern -> eel-lantern"],
  );
});

test("is less sure of very short names and of numbers", () => {
  assert.deepEqual(places("Al flew in 1984 with Jo.", "Al", "1984", "Jo"), [
    "Al -> Al?",
    "1984 -> 1984?",
    "Jo -> Jo?",
  ]);
});

test("matches other accents less surely, and the same accent in any form", () => {
  assert.deepEqual(places("Zoe, Zoë, Zoe\u0308, José", "Zoë", "Jose"), [
    "Zoe -> Zoë?",
    "Zoë -> Zoë",
    "Zoe\u0308 -> Zoë",
    "José -> Jose?",
  ]);
  assert.deepEqual(places("Zoe", "Zoë", "Zoe"), ["Zoe -> Zoe"]);
});

test("is less sure of a name joined to another word", () => {
  assert.deepEqual(
    places("Jean-Luc, half-Vane, d'Orla", "Jean", "Vane", "Orla"),
    ["Jean -> Jean?", "Vane -> Vane?", "Orla -> Orla?"],
  );
  assert.deepEqual(places("Vane'ra, foo_Vane, @Vane, Vane.com", "Vane"), []);
});

test("matches typographic apostrophes and any spaces inside a name", () => {
  assert.deepEqual(places("T’Pol and Ilsa\u00a0 Vane", "T'Pol", "Ilsa Vane"), [
    "T’Pol -> T'Pol",
    "Ilsa\u00a0 Vane -> Ilsa Vane",
  ]);
});

test("doesn't find a name that a line break splits", () => {
  assert.deepEqual(places("Ilsa\nVane", "Ilsa Vane"), []);
});

test("skips code, links, images, addresses, HTML, headings, and references", () => {
  for (const text of [
    "`Ilsa`",
    "```\nIlsa\n```",
    "[[Ilsa]]",
    "[[Bram|Ilsa]]",
    "\\[[Ilsa]]",
    "[Ilsa](https://example.com)",
    "[about Ilsa](x)",
    "![Ilsa](image:abc)",
    "[Ilsa][1]\n\n[1]: https://example.com",
    "[Ilsa]\n\n[Ilsa]: /ilsa",
    "https://example.com/Ilsa",
    "www.example.com/Ilsa",
    "<https://Ilsa.example>",
    "Ilsa@example.com",
    '<span title="Ilsa">',
    "<!-- loreum:section Ilsa -->",
    "<!-- Ilsa",
    "# Ilsa",
    "### The death of Ilsa ###",
    "Ilsa\n====",
    "Ilsa again\n---",
    "\\[[Character:Ilsa]]",
    "\\[[Bram|about Ilsa]]",
    "[the [old] Ilsa](https://example.com)",
    "[the\nlost Ilsa](https://example.com)",
    "[seen by Ilsa](https://example.com\n'at dawn')",
    "[![Ilsa](image:abc) and Ilsa](https://example.com)",
    "It is so.[^Ilsa]",
    "    Ilsa",
    "Then:\n\n\tIlsa\n\n    Ilsa",
    "- one\n\n      Ilsa",
    "## Steps\n    Ilsa",
  ]) {
    assert.deepEqual(places(text, "Ilsa"), [], text);
  }
});

test("finds names around what it skips", () => {
  assert.deepEqual(
    places(
      "# Ilsa\n\nIlsa `Ilsa` [Bram](x) **Ilsa** | Ilsa | [Ilsa enters]",
      "Ilsa",
    ),
    Array(4).fill("Ilsa -> Ilsa"),
  );
});

test("finds names in what only looks like code or a link", () => {
  for (const text of [
    "It goes on\n    Ilsa",
    "- one\n\n    Ilsa",
    "10. ten\n\n    Ilsa",
    "- one\n    - Ilsa",
    "[^1]: Ilsa",
    "[one\n\nIlsa](x)",
  ]) {
    assert.deepEqual(places(text, "Ilsa"), ["Ilsa -> Ilsa"], text);
  }
});

test("matches names in scripts without spaces inside a run of text", () => {
  assert.deepEqual(
    places("その日、山田太郎は東京へ行った。", "山田太郎", "東京"),
    ["山田太郎 -> 山田太郎", "東京 -> 東京?"],
  );
  assert.deepEqual(places("สมชายไปตลาด", "สมชาย"), ["สมชาย -> สมชาย"]);
});

test("matches a katakana name only as a whole katakana word", () => {
  assert.deepEqual(places("カイはカイロへ。アカイ。", "カイ"), [
    "カイ -> カイ",
  ]);
});

test("matches a Latin name next to Japanese, and a Korean one with a particle", () => {
  assert.deepEqual(places("Ilsaは行った", "Ilsa"), ["Ilsa -> Ilsa"]);
  assert.deepEqual(
    places("지민은 갔다. 지민이네. 박 지민을 보았다.", "지민", "박 지민"),
    ["지민 -> 지민", "박 지민 -> 박 지민"],
  );
});

test("ends a Korean name before its particle in a text with decomposed letters", () => {
  const name = "지민".normalize("NFD");
  for (const particle of ["은", "에게", "이라고"]) {
    const text = `${name}${particle.normalize("NFD")} 갔다.`;
    const [place] = new NameFinder(names("지민")).find(text);
    assert.deepEqual([place?.start, place?.end], [0, name.length], particle);
  }
});

test("reads a text with more code lines or links than a call takes arguments", () => {
  const finder = new NameFinder(names("Ilsa Vane"));
  for (const part of ["\n\n    Ilsa Vane", "[Ilsa Vane](a) "]) {
    const text = `${part.repeat(200_000)}\n\nIlsa Vane`;
    assert.deepEqual(
      finder.find(text).map(({ start }) => start),
      [text.length - "Ilsa Vane".length],
    );
  }
});

test("matches a name with punctuation of its own", () => {
  assert.deepEqual(
    places(
      "The Purge (Order 66) began. Dr. Quill read C++ to C.",
      "The Purge (Order 66)",
      "Dr. Quill",
      "C++",
    ),
    [
      "The Purge (Order 66) -> The Purge (Order 66)",
      "Dr. Quill -> Dr. Quill",
      "C++ -> C++?",
    ],
  );
});

const milliseconds = (work: () => void) => {
  const started = performance.now();
  work();
  return performance.now() - started;
};

test("reads long hostile text in linear time", () => {
  const finder = new NameFinder(names("Ilsa Vane", "a a a a b", "한솔"));
  const taken = milliseconds(() => {
    for (const part of [
      "[",
      "[a",
      "[a](",
      "\\[[a",
      "[^",
      "<!--",
      "<a",
      "a ",
      "](",
      "a@",
      "`",
      "#",
      "\n",
      "\n    a\n",
      "- a\n",
      "Ilsa ",
      "http://",
      "[a]",
      " \t",
      "한",
      "é",
      "a東",
      "éー",
      "한東",
    ]) {
      finder.find("Ilsa Vane " + part.repeat(100_000) + " Ilsa Vane");
    }
    finder.find("한솔은" + "\u0301".repeat(100_000));
  });
  assert.ok(taken < 5_000, `${taken} ms`);
});

test("reads a text as fast with thousands of names that start alike", () => {
  const order = (n: number) =>
    new NameFinder(
      names(
        ...Array.from({ length: n }, (_, i) => `The Order of Light ${i}`),
        ...Array.from(
          { length: n },
          (_, i) => `東${String.fromCharCode(0x4e00 + i)}京`,
        ),
      ),
    );
  const text = "The Order of Light 東東 ".repeat(5_000);
  const finder = order(5_000);
  assert.deepEqual(finder.find(`${text} The Order of Light 4999`).length, 1);
  const taken = milliseconds(() => finder.find(text));
  assert.ok(taken < 1_000, `${taken} ms`);
});

test("reads a word with many accents once for all the names that end at it", () => {
  const before = Array.from({ length: 98 }, (_, k) => "가 ".repeat(k));
  const finder = new NameFinder(
    names(...before.flatMap((words) => [`${words}한솔`, `${words}한솔이`])),
  );
  const accents = "\u0301".repeat(300_000);
  const text = `${"가 ".repeat(97)}한솔이${accents}라${accents}고`;
  const taken = milliseconds(() =>
    assert.deepEqual(
      finder.find(text).map(({ start, end }) => [start, end]),
      [[0, text.lastIndexOf("라")]],
    ),
  );
  assert.ok(taken < 500, `${taken} ms`);
});

test("keeps one list of names for all places of a name that many records have", () => {
  const guards = Array.from({ length: 1_000 }, (_, i) => ({
    id: `${i}`,
    name: "Guard",
    thing: false,
  }));
  const found = new NameFinder(guards).find("Guard walks. ".repeat(7_600));
  assert.equal(found.length, 7_600);
  assert.deepEqual(found[0]!.names, guards);
  assert.equal(new Set(found.map((place) => place.names)).size, 1);
});

test("pauses while it reads a long text and while it adds many names", () => {
  const pauses = (work: Generator) => {
    let count = 0;
    while (!work.next().done) count++;
    return count;
  };
  const finder = new NameFinder<SearchedName>();
  const many = Array.from({ length: 20_000 }, (_, i) => `Ilsa ${i}`);
  assert.ok(pauses(finder.add(names(...many))) >= 9);
  assert.ok(pauses(finder.search("Ilsa went ".repeat(10_000))) >= 9);
});

test("shows the sentence of a place as it reads", () => {
  const text =
    "It rained. **Bram** saw [[Ilsa Vane|the keeper]] near Saltmere, at dusk! Then he left.";
  const start = text.indexOf("Saltmere");
  assert.deepEqual(sentenceAround(text, { start, end: start + 8 }), {
    before: "Bram saw the keeper near ",
    words: "Saltmere",
    after: ", at dusk!",
  });
});

test("shortens a long sentence at a word", () => {
  const text = `${"word ".repeat(100)}Saltmere ${"more ".repeat(100)}`;
  const start = text.indexOf("Saltmere");
  const { before, after } = sentenceAround(text, { start, end: start + 8 });
  assert.match(before, /^…word (word )+$/);
  assert.match(after, /^ (more )+more…$/);
  assert.ok(before.length <= 170 && after.length <= 170);
});

test("a place keeps its context when words near it are linked", () => {
  const plain = "Bram saw Ilsa Vane near Saltmere.";
  const linked = "Bram saw [[Ilsa Vane]] near Saltmere.";
  const contextIn = (text: string) => {
    const start = text.indexOf("Saltmere");
    return placeContext(text, { start, end: start + 8 });
  };
  assert.equal(contextIn(plain), contextIn(linked));
  assert.notEqual(
    contextIn(plain),
    contextIn("Bram left Ilsa Vane near Saltmere."),
  );
});
