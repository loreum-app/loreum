# Family tree

Parents, children, and partners drawn as a tree, from the relationships a world already has.

## What a relationship means for a family

Relationship labels are free text, so a label alone can't say that someone is a parent. A relationship gets one new nullable column, `family`: what the source is to the target.

| Value                                                                       | Source is the target's              |
| --------------------------------------------------------------------------- | ----------------------------------- |
| `parent`, `adoptive_parent`, `step_parent`, `foster_parent`, `other_parent` | parent of that kind                 |
| `child`, `adoptive_child`, `step_child`, `foster_child`, `other_child`      | child of that kind                  |
| `partner`, `sibling`                                                        | partner, sibling                    |
| `none`                                                                      | not family, whatever the labels say |
| null                                                                        | whatever the labels mean            |

- One enum holds direction and kind together, so no invalid pair can be stored, and history, undo, export, and secrecy work as for any other column.
- With `family` null, only the built-in label pairs (`LABEL_PAIRS` in `@loreum/references`) have a meaning, and each side's label has to agree. "Father of" with "Adopted son of" doesn't agree, so it means nothing until an author chooses.
- New built-in pairs: adoptive, step, and foster parents, half-siblings, and "Partner of".
- `other_parent` covers a maker, a clone's original, or a guardian.
- Only relationships between two characters are family. "Parent of" between two companies is not.
- An author sets the meaning in the relationship dialog, or for every relationship with the same labels at once on the family tree page, which lists the labels the tree leaves out. The button that opens the list counts them for authors, and an author can take a choice back. Nothing is inferred from a label Loreum doesn't know.

Rejected: a table of relationship types per world. It would need its own history, export, and secrecy rules to answer the same question.

## Reading

`GET /projects/:slug/family-tree` and `GET /worlds/:slug/family-tree` return `{ people, ties }`: every character with a family relationship the reader may see, and those relationships.

A reader's answer is the answer of a world in which what they may not see was never written. A person is included only through a visible tie. Everything the page derives (generations, half-siblings, counts, order, layout) comes from this answer alone, so nothing hidden can shape it. The page never tells a reader that a parent is unknown or hidden. Only authors see "None recorded" where a group is empty.

A meaning an author chooses is read by everyone who sees the relationship. The dialog says so.

## Drawing

The tree is drawn around one person, with ancestors above, descendants below, and one row for each generation.

- **Layout** is our own, in `apps/web/lib/family-tree/layout.ts`. It places blocks of cards with a left and right edge for each row, the usual method for tidy trees, extended to couples and to ancestors on both sides. General graph layouts (dagre, ELK) treat partners as another rank and can't open one branch without moving the rest, and a tree layout (d3-hierarchy) allows one parent. No package is added.
- **Drawing, pan, and zoom** use `@xyflow/react`, which the quest flowchart already uses. The cards are plain HTML inside its viewport, and every open card stays in the document, so the keyboard and screen readers reach all of them.
- **Families** are sets of parents with their children. A family line joins the parents and drops to each child. Families that share a gap between two rows get separate heights, so no two lines overlap. Birth is a solid line and every other kind is dashed and named on the card. A partnership is a double line, and a dashed one when every period of it has ended.
- **One card for each person.** A child or partner already on the page gets a line to that card when the rows allow it. When they don't (an uncle who marries a niece, a time traveller who is his own ancestor), a small dashed card says "Also shown elsewhere" and leads to the one card. It never continues a branch, so a loop ends there.
- **Siblings** without a recorded parent share a dotted line above them. A sibling relationship between people who already share a parent adds nothing.
- **Opening and closing.** Each card opens its parents above and its partners and children below, and counts what is closed. The tree starts with two generations up and two down.

## Using it

- The page is `/projects/:slug/relationships/family?person=<slug>`, and `/worlds/:slug/relationships/family` on the wiki. It is reached from the relationships page and from a character's page. Without a person, it starts from whoever has the most descendants.
- Tree or list: the list has the same people by generation, with each person's parents, partners, and children in words. It is the first view on a phone, and the text form for screen readers.
- Arrow keys go from a card to a parent, child, partner, or sibling. Enter selects. Plus and minus on the keyboard open and close.
- Selecting a person shows their family, with links that select each relative.
- Authors can add a parent, child, partner, or sibling with the relationship dialog, opened with that person, the labels, and the meaning filled in. The page offers undo, through the world's history.
