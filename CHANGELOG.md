# Changelog

## [Unreleased]

## [0.22.1] - 2027-01-02

Pay for a plan inside Loreum, and a fix for timelines with very old eras.

### Fixes

- The email about deleting older change history now says why you got it and which worlds it's about.
- You pay for a plan right in Loreum, and your new plan shows at once.
- A badge by your picture shows your plan.
- Clicking a plan again, or in another tab, keeps the checkout you already opened.
- If you leave before paying, Loreum says nothing was charged and lets you continue.
- If the payment form can't load, Loreum says so and offers Stripe's own page.
- The timeline opens again in worlds with an era hundreds of thousands of years long ago, and new eras have a limit.
- The pricing page tells search engines which plans you can buy.
- If you pay for a second plan by mistake, Loreum refunds it and now says so.
- If you already pay for a plan, the pricing page sends you to your account page to change it.

## [0.22.0] - 2027-01-02

Plans for writers and teams, and a safer Loreum.

### Features

- The Pro and Team plans are on sale, by the month or by the year.
- You can invite co-authors with the Team plan, right from the invite or the Members page.
- Every change to your plan shows what you pay now, with tax, before you confirm it.
- You can move between Pro and Team, and unused time becomes credit.
- You can finish a payment that your bank asks about, or that failed, from your account page.
- When your plan keeps less change history, we email you a month before older changes are deleted.
- The privacy page says how we count visits.
- The terms say when you can get a refund, and you can write to support@loreum.app.
- Anyone except the owner can leave a world.
- Quests, conversations, and maps show what your co-authors save while you have them open, and who else is there.
- Your worlds page says whose each shared world is, and which are read-only.
- The notes page lists your newest notes first and shows more when you ask.
- The page that connects an AI app says when Loreum hasn't checked the app, and where it sends you.

### Fixes

- Where a photo was taken, and other camera details, are removed from pictures you upload.
- Players and the wiki see names, ages, and links only as far as the story has reached.
- Chapters and scenes that readers can't see yet leave no gaps in the numbering.
- A link to an invite that no longer works doesn't show the world any more.
- You can make a read-only world private.
- Leaving a world, or being removed, ends your API keys and AI apps for it for good.
- Being removed from a world no longer looks as if someone deleted the page you had open.
- Saving a map's name or place no longer replaces what a co-author changed meanwhile.
- Downloading your notes works in a world whose address isn't in Latin letters.
- Emailed codes work for a shorter time, and there are daily limits on sending them.
- You sign in again after a long time, even if you use Loreum every day, and AI apps ask for your approval again once a year.
- All your API keys and connected AI apps share one request limit, and there is a limit on keys per world.
- Loreum is better protected against harmful scripts and very large requests.
- API change: era and tag colors must be hex codes, notes come in pages, a picture has one exact address, and the entity list leaves out each type's fields.

## [0.21.0] - 2027-01-01

Restore a whole world to an earlier moment, and find your way around the relationship map.

### Features

- You can restore a whole world to an earlier time, after a preview of everything that changes.
- The relationship map opens with the whole world in view and names its most connected records.
- Point at a record on the relationship map, or at a connection in its details, to see what it is connected to and how.
- Memberships are dashed lines on the relationship map.
- The relationship map has zoom buttons and keys, and Reset view always brings you back.
- On a phone, the relationship map has more room, also with the phone on its side.
- The relationship map's panels no longer cover each other on a tablet.
- The relationship map fits itself to the window and the open panels until you move it.
- The history shows which changes are being undone, and a long undo says that it is still running.
- Undoing the rest of an import shows how far it is.

### Fixes

- Searching and locating on the relationship map also show records that a large world leaves out.
- The relationship map no longer turns by itself.
- Maps no longer say "Between eras" in a world without eras.
- Lines and symbols on the relationship map are easier to see in the light theme.
- Screen readers say what the relationship map shows.
- Loreum refuses texts of more than 100,000 characters in every form.
- API change: lists of records no longer include their long texts; read one record to get them.

## [0.20.0] - 2027-01-01

Give your world its own calendar, and see who belongs to whom in a family tree.

### Features

- A family tree draws a character's parents, children, and partners from the world's relationships.
- You can remove a relative from the family tree in one click, and undo it.
- A relationship can say what it means in the family tree, for labels of your own.
- The Consistency page lists events that readers can see but that name something hidden from them.
- The game data export includes who is a parent, child, partner, or sibling of whom.

### Your world's own calendar

- A world can have its own months, festivals, leap years, weekdays, seasons, and moons.
- You can date anything to a day, a month, a season, or a year, and Loreum shows it only that exactly.
- You choose whether dragging an event on the timeline moves it by years, months, or days.
- The timeline has a month view, in your workspace and on the public wiki.
- Before a changed calendar is saved, Loreum shows which dates change and who would see something new.
- Date fields take words, such as a month and a year, and open a month to choose from.
- The time sliders on maps move by days or months when the story covers a short time.
- Dates known only to the month no longer show as the first of the month on maps and the wiki.

## [0.19.0] - 2026-12-31

Bring your notes into Loreum, link the names in them, and see how your story and your world's rules fit together.

### Features

- You can download voice scripts and translation sheets that show what changed since the last ones, and upload translations.
- A story grid shows a work's scenes against its characters, plotlines, or places, and who or what is missing for long.
- Find names in your texts that match a record but aren't linked to it yet, and link one, several, or all of them.
- You can add ready-made types for species, cultures, languages, magic systems, spells, and technologies to any world, each with a stat sheet to fill in.
- A character's species can link to a species record, and the species' page lists its characters.
- Relationships can say that one record needs another or is strong against it, and you can draw them as a skill tree or tech tree that reads down, up, or from left to right.
- Drag from a card in a skill tree or tech tree to an empty space to add what comes next.
- Move the cards of a skill tree or tech tree, and tidy them up without losing the shape you gave it.
- Draw a line across a skill tree or tech tree to give everything past it a level or an era.
- Cards in a skill tree or tech tree show the record's profile image or icon.
- Any record can have its own icon, for when it has no image.
- The game data export includes what needs what and what is strong against what.
- You can import spreadsheets, Markdown notes such as an Obsidian vault, and World Anvil exports, and check everything before it is saved.
- Bring in notes in other formats with your own AI app or a blank spreadsheet that you can download.
- The history shows an import as one entry, which you can open or undo.
- Before an undo in the history, Loreum says how many records it takes back.
- The world sidebar is shorter: Import files, World bible, Unlinked names, Consistency, Style Guide, and History are under Tools.
- A world opens on a Dashboard with its counts, the progress of its scenes, the last changes, and what needs attention.
- You can add outcomes to a conversation from its card in a quest.
- Bend the lines in a quest flowchart.
- A world's settings share one menu, with members, reader or game setup, custom fields, API keys, and export.
- Adding a type opens one dialog, where you choose a ready-made type or make your own with its icon and color.
- The Entities heading in the sidebar opens the Entities page.
- Edit each part of a scene's outline by itself, right where it is shown.
- Add a scene's characters first, then mark whose point of view it is told from, in novels only.

### Fixes

- Two names that differ only by an underscore or a percent sign no longer count as the same name.
- Links that look like outlined buttons show their border in the light theme.
- Opening a list to choose from no longer moves the page below it.
- Checkboxes without a label are easier to press.
- When something still in use stops an undo, Loreum says which record it is.
- Links to an event open it on the timeline.
- A line back to an earlier card in a quest goes around the cards.
- Two people can check the same world's consistency at once.
- The account page's link to a world's credit opens the credit.
- Every page of a world is centered, with the same margins.
- The button that chooses a file looks like a button.
- Long type names show in full in the sidebar.
- A character chosen both as the POV and as a character no longer seems to disappear from the scene.
- Saving a scene keeps the roles of its characters.
- Pressing Enter in a list that you can search chooses the first match.
- Text links react only where their text is.
- Screen readers say what is chosen in lists that you can search.
- When you do something too quickly, Loreum says so in plain words.
- Descriptions and messages in the app are shorter and easier to read.
- Hints on empty pages no longer run to the edges of their box.

## [0.18.0] - 2026-12-28

Search a whole world, check its story, and take it with you as documents or game data.

### Features

- Search your whole world with Ctrl+K, or on a search page with filters.
- Story facts can be a yes or no, a number, or a text, and a new page lists every fact and where it is used.
- The new story checker finds lines nobody can reach, conditions that can never be met, and dead ends.
- You can download quests, conversations, and character and item sheets as game data for a game engine.
- You can download a world as Markdown files.
- You can download a work, or chosen chapters of it, as a Word document or an EPUB.
- You can let a world's players or readers see its storyboard, without secrets, notes, or drafts.
- Free generators for names, characters, places, organizations, items, creatures, and quests, with no account needed.
- A world bible to print or save as a PDF, for authors, players, or the public.
- A Consistency page that lists dates, ages, names, relationships, and links that don't fit together.

### Fixes

- Deleting a type together with its records works for types with many records, and so does undoing it.
- Renaming a record that a great many texts link to works, and so does undoing it.
- Authors get a note when a player's AI app is refused a name for their character.
- Undo changes only the world it belongs to.

## [0.17.0] - 2026-12-27

Authors can write in the same text at the same time, and texts save by themselves.

### Writing together

- Authors of a world can write in the same text at the same time, and see each other's names and cursors.
- Texts save by themselves while you write, and say when they are saved.
- You can go on writing when the connection drops. Your changes are saved when you reconnect.
- A scene's page has its history, where you can restore an earlier version.
- Open pages show what others save without a reload, for players too.
- You can see who else has a record open, and who is editing it.
- When two authors change the same record, both changes are kept, and Loreum asks which to keep where they differ.
- AI assistants can check that a text hasn't changed before they replace it.
- Editing one section of a page closes the others, unless they have unsaved changes.
- On a phone, a scene's outline opens as a drawer over the text.
- You can edit a scene's outline beside its text, without going to the work's page.
- Sections slide open and closed when you start and stop editing.

### Fixes

- Dropdowns such as a scene's draft status show the chosen option's name.
- Spaces at the end of a line no longer leave codes in the text, and codes left earlier are gone.
- A text that is too complex to show with formatting opens as Markdown.
- Editing a text no longer repeats quote marks around task lists or adds extra line breaks.
- A line above a nested list with an empty first item no longer turns into a heading.
- Two changes in one request no longer show a player's AI assistant the hidden end of a name.
- Secret passages in Notes no longer offer to be shared, since only authors read Notes.
- A secret passage that leaves Notes is shared with nobody until you share it again.

## [0.16.5] - 2026-12-26

Notes are for authors only, and hidden records no longer show through the names around them.

### Fixes

- A player's saves and world settings no longer hint at what the story cutoff hides, and their timeline draws an era that runs past the cutoff up to it.
- Lore categories, custom types, kinds, tags, and map layers with nothing a player or wiki reader may see are left out for them.
- The answer to a player's save shows their character as the next read does.
- Notes on characters, places, organizations, and items are for authors only, and no longer show on the public wiki.

## [0.16.4] - 2026-12-24

Fixes for what players and readers can see after an undo and past a story cutoff.

### Fixes

- When an undo brings back something secret or its older words, only you and your co-authors can read it until you share it again.
- Undo names the secrets it stops sharing.
- A player can undo renaming their character to a name with a colon.
- What comes after a world's story cutoff stays hidden from readers and players in more places.

## [0.16.3] - 2026-12-24

Fixes for names and secrets that could show too early, and for line breaks.

### Fixes

- In a world with a story cutoff, a name that starts at a secret event stays hidden from readers and players.
- A record with no name that is safe to show at the story cutoff stays hidden from readers and players.
- Undoing a character's deletion no longer shares again what you stopped sharing since.
- A line break at the end of a paragraph no longer leaves a backslash in the saved text.

## [0.16.2] - 2026-12-24

A corrected Compare page and an updated roadmap.

### Fixes

- The Compare page has current facts about World Anvil, Campfire, Notion, and Loreum.
- The Roadmap page lists new planned features, and no longer a desktop app.

## [0.16.1] - 2026-12-23

Fixes for public wiki pages.

### Fixes

- Wiki pages with many linked texts, such as a long timeline, load reliably.
- Links to other sites in public wiki text no longer pass on search ranking.

## [0.16.0] - 2026-12-23

Map layers, regions whose borders change over the story, and plot structures.

### Maps

- Maps have layers that anyone can show or hide.
- A map layer can be secret, so only writers see it and what is on it.
- You can draw regions on a map, such as kingdoms, and link them to a location or organization.
- A region's borders can change over the story.
- Regions that share a border can be changed together.
- AI apps can add map layers and draw regions.

### Plot structures

- A new plotline can start from a built-in plot structure, with guidance for each plot point.
- A plotline shows which plot points are written, and where they fall in the story compared with where they usually do.
- You can save a plotline as a structure and start other plotlines in the same world from it.
- You can undo creating a plotline from a structure, and deleting a structure.
- The public wiki leaves out plot points you haven't written yet.
- AI apps can read your plot structures and start plotlines from them.

### Timeline

- Loreum warns you before deleting an event would show players or the public what it was hiding.

### Fixes

- Checked boxes are visible in dark mode.

## [0.15.0] - 2026-12-23

Who knows each secret and since when, secret sections inside a text, and email notifications.

### Who knows what

- You can say which characters know a secret, and from which event they know it.
- A secret can be shared with all players or with one player.
- A character's page lists everything that character knows.
- You can prepare reveals that start when your players reach an event.
- You can view your world as a player at any point in the story.
- You can choose who knows a secret while you write it.

### Secret sections

- Part of a text can be a secret section that only the people you choose can read.
- Players can edit their character's text without losing or seeing its secret sections.

### Email notifications

- Loreum can email you about comments, replies, shared records, and changes in your worlds.
- You choose what each world emails you about, and can turn emails off from any email.

### AI apps

- AI apps can read and write who knows what, and secret sections.

### Fixes

- A player's history no longer lists changes to records that aren't theirs.
- A player's edit no longer overwrites a text that changed while they were writing.
- Long texts near the size limit save again.
- Error reports no longer include invite links.

## [0.14.0] - 2026-12-23

Quests as flowcharts, conversations with branching replies, and works named for what they are.

### Quests

- Tabletop and video game worlds have a Quests section, with each quest's giver, place, reward, and status.
- A quest is a flowchart of steps, choices, conversations, and endings that you draw, connect, and rearrange.
- Choices can depend on what happened earlier, or on a note such as a skill check, and the flowchart shows which paths lead nowhere yet.
- On a phone, a quest is a list of its cards with the same editing.
- Quests start hidden; when you show one, players see its summary, giver, status, and reward, and never the flowchart.
- Loreum asks you to confirm before players can see a quest.
- Dragging a path from a card and letting go over empty space adds the next card there.
- Double-clicking a conversation card opens it, and right-clicking a card shows what you can do with it.
- Organizations can give quests, and you can mark any type of your own, such as droids or creatures, as characters who give quests and speak.
- Quests can be linked from text, found in search, and undone from the history.
- A quest can belong to a part of a work, such as a mission.

### Conversations

- Conversations are written as an outline or as a flowchart from the top down, with the speaker's voice notes beside them.
- After each reply you choose what happens: an answer, a skill check with a pass and a fail, another section, the earlier replies, or an ending.
- A long conversation can be split into named sections that lines lead to from anywhere.
- You can drag a reply, with everything that follows it, to any other line's replies.
- Lines and replies can depend on what happened earlier, and can make something true for later.
- The ways a conversation ends are its exits in every quest that uses it, and a conversation without endings leads on by itself.
- You can try a quest or a conversation and pick replies to test each path.

### Works

- A work is a novel, film, TV season, game, or campaign, and its parts are called chapters, acts, episodes, missions, or adventures.

### D&D template

- New 5e campaign worlds use the Quests section, and existing ones can move their quests into it.
- A custom field can refer to a quest.

### AI apps

- AI apps can read and write quests and conversations, and set a work's format.

## [0.13.0] - 2026-12-22

Invited players and readers, secrets, comments and notes, world types, and a sheet designer with tables and formulas.

### Sheets

- A type's fields and sheet are designed on their own page, with a live preview and formulas checked as you type.
- Designing a sheet shows what is unsaved, and you can undo one change at a time or discard them all.
- Custom fields can hold dice such as 2d6+1, pools with a current value and a maximum such as hit points, and values calculated from a formula.
- Number fields can show a sign, a percentage, or a roll to beat such as 3+, with a fixed number of decimals.
- Score boxes with a calculated modifier, and a signed number format, replace the ability score and signed number options.
- Sheets made with the older ability score and signed number options keep their modifiers and signs.
- Sheets can hold tables with your own columns, such as weapon profiles or hardpoints, with totals, averages, and calculated columns.
- A table column can link each row to another record, and formulas can read that record's values, such as a fitted weapon's damage per second.
- Sheets show pools as bars, tick boxes, or counts, and calculated values update while you edit.
- A sheet shows its fields in the order you set, both when you read it and when you edit it.
- Each section of a sheet has its own Edit button and saves only its own values.
- Tables on a sheet show one card per row on a phone.
- Each type has a switch that hides its sheet from the public wiki and keeps its summary fields.
- New 5e campaign worlds get sheets with hit point bars, tick boxes for spell slots, death saves, and exhaustion, an attacks table, and a calculated proficiency bonus, spell save DC, and Passive Perception.
- The history names table rows that were added, removed, changed, or moved, and where a moved row went.
- AI apps can add, change, or remove single table rows without resending the whole table.

### Members and players

- A setup page gathers what your players see and can do: character sheets, the public wiki, the story cutoff, and each player's rights.
- GMs choose whether players see each other's character sheets, and whether they see NPC sheets; new 5e campaign worlds also start with monsters' stat blocks hidden.
- Worlds can have players or readers who join through invite links, with a Members page to manage their characters and rights; other GMs and Authors arrive with the Team plan.
- Invites go to one email address: Loreum emails the link, and an account with another address joins with a code sent to the invited one.
- A player sees that they are a player in the sidebar, and which character is theirs.
- A world is a story, a tabletop game, or a video game, which decides what its members are called and which player settings it has.
- The new-world page asks which type of world you are making, with the template's answer chosen for you.
- Authors can mark a whole character, place, lore article, event, era, or relationship secret, which hides it from players and the public wiki.
- Players can read everything in the world that isn't secret, by the same rules as the public wiki, plus their own characters' secrets.
- Players can edit their own characters' text, other names, custom fields, and pictures, and see and undo their own changes in the history.
- Players have a daily limit on pictures they upload outside a gallery, so unused uploads can't fill the owner's storage.
- Owners and GMs can view the world as one of their players from the Members or setup page, seeing only what that player sees and changing nothing.
- Admins can turn on AI apps for a player on the setup page; turning it off stops the player's API keys and AI connections at once.
- Players with AI apps turned on can connect an AI app or make an API key, which reads what they read, edits only their characters, and comments and writes notes as their switches allow.
- Read-only members can still connect an AI app, with read-only access.
- The page for connecting an AI app lists the worlds you belong to where your role can connect one.
- The history names the person behind each change, including changes made with their API keys and AI apps.
- When your plan stops covering everyone in your worlds, you get time to choose who stays active; the others become read-only until there is room again.
- Members who join before billing opens stay active on every plan.

### Comments and notes

- Members can comment on records and wiki pages, to everyone or to the GM only, and admins can turn commenting off for a player.
- Members can keep private notes, write notes to the GM or the whole party, and write session notes about timeline events together.
- An author can add a session note to the world, as an event's description or a new lore article.
- Members can download the notes they wrote, and world backups include comments and shared notes.
- Nobody can comment or write notes in a world that is read-only because of its owner's plan.

### New worlds

- Creating a world opens its own page, with room to compare templates and choose a plan.
- Each available template has a button that starts a world from it.
- Create-a-world buttons take signed-in writers straight to the new world, and others sign up first and come back to it.
- After confirming your email address you return to the page you were on.
- A new world named "New" gets a numbered address, because the new-world page uses the plain one.

### Timeline and maps

- Timeline event forms let you choose the characters and other entities involved, which places them on maps.

### Wiki

- A picture of a published world opens for readers only when something they can see uses it.

### Documentation

- The documentation has guides to sheets, to members and players, and to maps and journeys.
- The Features section has a page for maps and journeys.
- The API reference explains how the export format may change within a version, and that renewing image links changes nothing in the world.

### Admin

- The admin dashboard lists every sign-in provider the server offers, including ones no account uses yet.

### API

- Refused exports and rate-limited requests carry a code that says why, so backup jobs need not read the message.
- Backup jobs can check whether a full export is allowed, and when the next one is, without using it.
- Exports give each image file a fingerprint of its contents, so backup jobs can skip files they already have under another image.

### Fixes

- The public wiki no longer gives away a record that the story cutoff hides when a custom field links to it.
- The visibility menu shows Private, Unlisted, or Public instead of the raw setting.
- Editing a journey's travelers, leaving date, or starting place now checks that everyone is at the starting place when it leaves, as recording one does.
- The new world page scrolls again.
- The world sidebar scrolls as one, with a scroll bar when it doesn't fit.
- Browser tabs and the back button's history name the page you were on.
- The windows for creating records are wider on a computer.
- Signing in with a different provider than your account uses now tells you which one to use, instead of offering a second account.
- A lost connection no longer sends you to the sign-in page; the page says so and tries again.
- The worlds page says when your worlds couldn't be loaded, instead of showing an empty list.

## [0.12.1] - 2026-12-17

A fix for where Loreum sends you after signing in.

### Fixes

- After signing in or signing up, Loreum only returns you to pages on Loreum itself.

## [0.12.0] - 2026-12-17

Maps with routes and journeys, character sheets, world templates, new sign-in options, and Pro plans.

### Maps

- Pin places on a map image, and see where events, scenes, and characters were at any point in the story.
- Draw routes between places, and characters' travel paths follow them.
- Record a party's journey on a map, and watch the travelers move along the way as the time changes.
- Mark minor places as waypoints, which maps draw as dots and lists of places leave out.
- Give a map a scale to measure distances and see how long routes and journeys are.
- Choose what a map shows: routes, journeys, place names, and people's names, or only the people you pick.
- See who travels on each journey, and create an event for a journey's arrival as you record it.

### Sign-in

- You can sign in with Discord or LinkedIn, and confirm your email address with a code we send you.
- Each sign-in method is its own account; if your email already has an account, you're asked before a new one is created.
- Your account page shows how you sign in.

### Plans and billing

- Pro can be bought monthly or yearly, with tax added at checkout, once billing opens.
- Extra image storage can be added to Pro, monthly or yearly.
- The account page shows your plan and storage and lets you manage billing.
- Worlds made before billing opens stay editable on every plan.
- Finishing two checkouts at once charges you once: the second is refunded and canceled.
- Read-only worlds are marked in your list of worlds, and their editing controls are hidden.
- Renewal and plan end dates show the same day in every time zone.
- The pricing page says who Pro's players are for: game masters and their tabletop groups.

### Templates

- New worlds can start from a 5e campaign or fantasy novel template.
- Creating a world walks you through choosing a template and its setup.
- Bonuses on character sheets show their sign, and long text shows at full width.
- Fields can show on a sheet in a page's main column; a blank sheet takes one line until you fill it in.
- The field editor sets each field's section again, suggesting the sections a type already uses.
- Loreum calls your worlds worlds everywhere, including on the pricing page.
- The change history shows values the way character sheets do.

### Timeline

- You can type dates such as 2 March 1492 into date fields, with the calendar still a button away.

### Wiki

- Entry pages use the full width of the page, and an entry with nothing to show has no empty infobox.

### Community

- The Discord invite is in the Resources menu, the account menu, and beside the home page's opening section.
- The footer's community links show the GitHub and Discord logos.

### Security

- A copied session cookie stops working soon after your browser replaces it, and using it ends that session.
- Signing in with a new provider no longer joins an existing account with the same email.
- An account must confirm its email address before it can do anything else.
- Each browser you sign in from gets its own session, so one can no longer sign another out.
- Another site can no longer sign you in to someone else's account through Google sign-in.

### Operations

- Admins can choose to receive operator alerts by email.
- The service reports its health and errors to monitoring.
- Releases deploy without downtime, and backups are stored off-site every night.

## [0.11.2] - 2026-12-15

Security fixes from a full audit, and updated libraries.

### Security

- Crafted text can no longer slow down wiki previews, word counts, sign-in, or image uploads.
- API keys can no longer delete a world.
- Someone else's private world looks the same as one that does not exist.
- URL fields accept only web addresses.
- MCP requests can no longer bundle several calls into one.
- Image uploads accept only the image and a few small fields.
- App registrations for connections are rate limited, and unused ones are removed.
- Next.js, the MCP SDK, and the image and upload libraries are updated for security fixes.

### Limits

- Lore articles and scene manuscripts are limited to 100,000 characters.

## [0.11.1] - 2026-12-15

Public wiki pages and large relationship maps load reliably again, and the pricing page shows the new prices.

### Fixes

- Public wiki pages no longer fail when many people read at once.
- The relationship map of a large world shows every portrait instead of having some refused.

### Pricing

- The pricing page shows the new plan prices, before tax.

## [0.11.0] - 2026-12-15

Links between records always stay inside their world, and admins have a usage dashboard.

### Admin

- Admins have a dashboard of sign-ups and usage.

### Reliability

- The database keeps every link between records, such as tags, scene casts, and gallery images, inside one world.

## [0.10.0] - 2026-12-14

Dates, names, and ages that follow the story, richer scenes, a spoiler-free public wiki, SVG uploads, and backups through the API.

### Timeline

- Both sides of year 0 can be dated, such as 0 BBY and 0 ABY.
- Events can be dated before the timeline's start.
- A character who dies and later returns shows their age at death until the return, then ages again.
- Timeline events and scenes show each character's age then and the name they go by then.
- A lore article can be about a timeline event or era, and the timeline lists it there.

### Entities

- Characters, locations, and organizations can have a kind, such as Droid, with its own custom fields, and lists can be filtered by kind.
- Other names and status changes can be added, changed, or removed one at a time.
- AI clients and the API can name a parent organization, an entity reference field's value, or a custom item type by its slug.
- A tag created by tagging an entity or lore article appears in History.

### Scenes

- A scene can have several locations, plotlines, and POV characters.
- Scenes suggest characters and items mentioned in their text, with a button to add each to the cast.
- Scenes created or updated over MCP can set the cast.

### Links

- A link can name a record by the words in its name's closing parenthesis, such as Order 66 for The Jedi Purge (Order 66).
- A link that names nothing suggests records with a similar name, in the editor and over MCP.
- Storyboard lists show links in plotline descriptions and work synopses as plain words instead of raw brackets.

### Public wiki

- A world can have its public wiki show the story only up to a chosen date.
- Links to other records in event, era, scene, plotline, plot point, and work descriptions and in entity summaries work on the public wiki instead of showing as raw brackets.
- Public wiki pages show a change on the next visit instead of up to a minute later.

### Relationship map

- You can zoom the relationship map's timeline to a range of years, and each world can set the range the map opens at.
- On the public wiki, the relationship map fills the window, and the list has its own view.

### Images

- SVG images can be uploaded; they are stored as PNG pictures.
- AI clients can upload several images in one request.

### API

- Project owners can export everything in a project, with a list of its images, for backups.
- Backup jobs can ask for only what changed since their last export, including what was deleted.
- Exports include download links for every image, which backup jobs can renew.
- Images of public worlds can be cached at the edge, and leave the cache when they stop being public.
- Rate limits now hold across all API servers, and a refused request says when to retry.
- Exports have a stricter limit than other requests, and a project can have one completed full export a day, with an interrupted one able to be retried.
- Rate limits can no longer be avoided by sending a different invalid token with each request.
- Operators can watch request metrics and get an alert by email or webhook when one client floods the API or rate limiting stops working.
- Breaking (MCP): the field schema read returns the type's kinds with its fields instead of a plain list.

## [0.9.1] - 2026-12-09

The landing and sign-in pages have new hero art.

### Site

- The landing and sign-in pages have new hero art, which loads sharp on phones and tall screens.

## [0.9.0] - 2026-12-08

Relationships have a label for each side and a period on the timeline, the relationship map is a 3D galaxy, and each world can choose a theme.

### Relationships

- Each relationship has a label for each side, so it reads correctly from both entities.
- New relationships need a label for each side, with a checkbox when both read the same.
- Older relationships with one label are listed under Other connections.
- Relationships can start and end at timeline events or dates.
- Organization membership is a kind of relationship, with periods, history, and undo.
- Wiki entries chart when each relationship held.
- Relationships show an entity's age at their start when its birth or founding is on the timeline.
- The relationship map is now a 3D galaxy with a timeline you can scrub, in the workspace and on the public wiki.
- Connect two entities from the map with connect mode, which replaces drag-to-connect.
- A focused entity's connections can be arranged on a sphere or a flat disc, and entities in front of it fade.
- Point at a line on the relationship map to read its relationship, and click it in the workspace to edit it.
- The relationship map can go full screen.
- Saved positions on the old relationship graph are no longer kept.

### Themes

- Worlds can use one of four themes, Loreum, Flat, Fantasy, or Console, in the workspace and on the public wiki.
- Links and small amber text in Loreum's light mode are slightly darker for readability.
- Form fields, switches, and focus rings have stronger outlines on every page.
- AI apps can read and change a world's theme.

### Characters

- Characters have a gender, which suggests the matching relationship labels.
- Worlds can turn on pronouns for characters.
- Changing a character's gender offers to update the gendered labels in one change.

### Editing

- Dates for relationship periods and other names are entered in the world's calendar.

### Fixes

- The relationship delete confirmation says the delete can be undone from History.

### API

- Breaking: organization member lists are replaced by membership relationships, and member roles have the same length limit as relationship labels.
- The two-way flag on relationships is deprecated.
- Creating or updating an entity with another type's fields is refused.
- Breaking: the saved graph layout endpoints are removed.

### MCP

- Breaking: the relationship and entity tools changed, including memberships and the role length limit; reconnect AI clients after upgrading.

## [0.8.1] - 2026-12-06

Custom calendars can count year 0 on the before side, and editing warns about secret names and unsaved changes.

### Timeline

- Custom calendars can count year 0 before zero, so it reads as 0 BBY.

### Editing

- The other names editor notes when an old address still leads to the page of an entity with a secret name.
- Signing out asks first when unsaved changes would be discarded.

## [0.8.0] - 2026-12-04

AI clients use one write tool per kind of record and one delete tool, and changes that collide with other work are retried automatically.

### Fixes

- Changes that collide with other work in progress are retried automatically before you are asked to try again.
- Links in an open page follow renames right after your own edits, when you return to the tab, and shortly after otherwise.

### API

- Chapter and scene positions must be positive.

### MCP

- AI clients make changes with one tool per kind of record, each taking lists of changes saved all or nothing.
- AI clients delete any kind of record with one delete tool, which asks for confirmation.
- Breaking: the per-action write tools and the batch tool are replaced; reconnect AI clients after upgrading.

## [0.7.1] - 2026-12-04

Undo, renamed records' old addresses, and timeline ordering work more reliably.

### Fixes

- Undoing a delete or an edit links statuses and other names to their events again, and a later event delete no longer blocks it.
- Undo no longer overwrites a later change made in the same instant.
- Old addresses of renamed records redirect without browsers remembering them for good, and undoing a rename gives the old address back.
- The public wiki no longer follows an old address whose name is now a secret other name.
- Timeline events are listed in date order in the workspace, over AI connections, and on the public wiki.
- Signing out removes unsaved drafts from the browser.
- An open chapter or scene form on a work page stays open when the page reloads its data.
- Changes that collide with other work in progress say to try again, and busy worlds no longer slow down the rest of the app.

### API

- Changing a record by an old address fails with a message naming its current address.
- Chapter titles and positions have the same limits as for AI clients, and new timeline events no longer need a sort order.

### MCP

- Read-only AI connections can list a world's change history.
- AI batches too large for the world's history are refused, so every saved batch can be undone.

## [0.7.0] - 2026-12-03

AI clients can edit and delete everything they can create, review and undo recent changes, and make many changes in one all-or-nothing step.

### MCP

- AI clients can edit and delete everything they can create.
- AI clients can list recent changes and undo them.
- AI clients can make many changes in one all-or-nothing step that one undo reverses.

## [0.6.0] - 2026-12-03

Records have statuses that change at timeline events, shown on the wiki and the timeline.

### Statuses

- Records have statuses that change at timeline events, shown on the wiki and the timeline in place of the old single status.

### MCP

- AI clients can read and set a record's status changes.

## [0.5.2] - 2026-12-03

Lists show a record's other names, and a renamed record's old address still opens it.

### Other names

- Lists show other names and give each one an entry, and a renamed record's old address still opens it.

## [0.5.1] - 2026-12-03

New-item dialogs ask before discarding typed text, and unsaved edits in more forms survive a reload or a rename.

### Editing

- Closing a new-item dialog with text in it asks first, and unsaved edits in more forms survive a reload or a rename.

## [0.5.0] - 2026-12-03

Era dragging, a timeline that opens in Gantt view with a full window mode, other names for records, and Save and Cancel with a guard against losing unsaved edits.

### Timeline

- You can drag an era on the timeline to move it and its events together.
- The timeline opens in Gantt view, and the chart has a full window mode.
- The event card saves with Save and Cancel, like the rest of the app.
- The label that shows dates while you drag on the timeline stays on screen.

### Other names

- Characters and other records can have other names, each for a period of the timeline.
- The wiki, search, links, and the timeline use a record's other names.
- Secret names stay off the public wiki.

### Editing

- Leaving unsaved edits asks before discarding them.

### MCP

- AI clients can move an era with its events and set a record's other names.

## [0.4.0] - 2026-12-03

A rebuilt timeline chart, gallery image positioning, a sortable worlds directory, addresses in every script, and MCP tools for images and galleries.

### Timeline

- The Gantt view is rebuilt with zooming, an overview strip, collapsible eras, and search.
- You can create and edit events in place, and drag events to move them or change their dates.
- Undo and redo cover timeline moves, edits, and deletes.
- Custom calendars can label years before zero differently, such as "19 BBY".
- A single-point event no longer shows a two-year length.
- API: timeline event changes name the history entry they recorded, so a client can undo them.

### Galleries

- You can reposition a gallery image to choose which part stays in view, and thumbnails and avatars use that position.
- The gallery's Done button stays in view while you edit a tall image.

### Worlds directory

- You can sort the worlds directory and load more worlds as you browse, and each card shows the world's size and when it last changed.
- Tile grids keep every tile the same size.
- API: `GET /worlds` returns a page of worlds instead of an array.

### Addresses

- Names in non-Latin scripts get working addresses in their own script.
- Accented letters and punctuation in names produce readable addresses.

### MCP

- AI clients can upload images, manage entity galleries, and set the timeline calendar.

### API keys

- You can close the panel that shows a new API key once you have copied it.
- Copy buttons no longer cover the code they copy.

## [0.3.0] - 2026-12-01

A redesign of the whole site and workspace, plus images, a rich text editor, manuscripts, links between records, and real undo.

### Workspace

- Entity records share one layout with a header, ruled sections, and a side panel for images and facts.
- You edit a record one section at a time, and unsaved sections are restored when you come back.
- Entity lists show thumbnails, summaries, and an instant filter.
- Dropdowns can clear their selection and create a new record from the search text.
- Delete asks for confirmation in a dialog.

### Editor, links, and lore

- Long text fields use a rich text editor that saves Markdown.
- You can link text to other records Wikipedia style, and renaming a record updates every link to it.
- Records show which other records link to them.
- Lore is organized as Wikipedia-style articles with categories, sub-articles, contents, and an infobox.

### Images

- Characters, locations, organizations, and custom types have image galleries with a chosen profile image.
- You can place images inside any text.
- Images are stored privately and resized for each place they appear.
- The account page shows how much image storage you use.

### Storyboard and manuscript

- Each scene has a manuscript with a focused writing view, word count, and draft status.
- You can read a work or chapter as one continuous manuscript.
- You can drag chapters, scenes, and plot points to reorder them.

### Timeline

- You can create, edit, move, and delete eras in the app.
- Dragging an event past its era's edge stretches the era, and the list view groups events by era.

### Custom types

- Custom types can define typed fields, such as numbers, dates, choices, and links to entities, grouped into sections.
- You can choose an icon for each custom type and a color for each built-in type.

### Site and public wiki

- The landing page, docs, and pricing pages are redesigned, with light and dark themes.
- After signing in you land on your projects.
- You can publish a public creator profile and credit it, or another name, on your worlds.
- The public wiki is rebuilt with sidebar navigation, page contents, instant search, links between entries, and hover previews.

### Change history

- Each history entry describes what changed, with a word-level comparison for long text.
- Undo now restores the data. Entries recorded before 0.3.0 cannot be undone.
- How long history is kept depends on the plan, and each project always keeps its most recent changes.

### MCP and API

- MCP tools cover manuscripts, reordering, eras, lore categories, typed fields, and built-in type colors.
- API: names can no longer contain `[[`, `]]`, `|`, or line breaks.
- API: type colors must be six-digit hex colors.

## [0.2.4] - 2026-11-27

A change history for every write, and a per-project style guide.

### Change history

- Every change from the app, MCP, and the API is recorded in the project's history.
- The history page lists changes with filters and an undo button.
- How long history is kept depends on the plan.

### Style guide

- Each project has a style guide for point of view, tense, voice, tone, and other prose rules, which AI tools can read and update.
- Characters have voice notes and scenes have style notes.

### Fixes

- Creating or renaming a custom entity type no longer fails with "Invalid request data".
- Editing a relationship from an entity page opens a dialog.
- The public wiki shows items on public worlds.
- The sidebar stays in place while the workspace scrolls.

## [0.2.3] - 2026-09-18

Items can be filed under a type, moved between types, or left untyped.

- You can set, change, or clear an item's type while editing it.
- Moving an item into a type that already has an item with that name is refused.

## [0.2.2] - 2026-09-18

Custom entity types and projects can be edited and deleted.

### Custom types

- You can rename a custom type and change its description, icon, and color.
- Deleting a type that still has entities asks whether to move them to another type or delete them, and shows what will be removed.
- API: deleting a type that still has entities requires saying what happens to them.

### Projects

- You can rename, describe, change the visibility of, and delete a project in settings.
- You choose a project's visibility when you create it.

### Fixes

- Entities created on a custom type's page are filed under that type, and items with no type have their own page.
- Entity names must be unique within a type.
- Entity pickers and wiki pages show an item's real type.
- Failed creates show the server's error message.
- Clearing a description saves it as empty.

### Plans and MCP

- Plan limits are not enforced while billing is off, and Free users see a notice about the limits to come.
- MCP tools can create, edit, and delete custom types and update project details.

## [0.2.1] - 2026-09-18

ChatGPT connectors, wider OAuth client support, and tests that no longer touch development data.

- ChatGPT can connect to a world, including for deep research.
- MCP OAuth accepts client metadata documents, which claude.ai prefers.
- The API test suite uses its own database and refuses to clear any other.
- The web app has a test suite.
- The docs mark real-time features as planned and explain the Cloudflare setting that blocks hosted AI clients.
- CONTRIBUTING.md matches the current repository.

## [0.2.0] - 2026-09-05

AI clients connect to a world over MCP with OAuth.

- Each world has its own MCP URL, which claude.ai, Claude Code, Cursor, and other clients connect to with OAuth.
- A consent page lets you choose the world and the access to grant, and project settings list connected apps you can disconnect.
- API keys remain available for scripts and clients that only send headers.
- MCP tools can read and write entities, relationships, lore, the timeline, the storyboard, and tags, and search a whole project.
- Read-only connections never see write tools.
- The toolchain is updated to current major versions.
- The site is rewritten around AI-assisted writing.

## [0.1.0] - 2026-04-02

Initial open source release.

- Characters, locations, organizations, items, and custom entity types, with relationships and a relationship graph.
- A timeline with eras, a Gantt chart, and custom calendars.
- A lore wiki with categories and tags.
- A storyboard with plotlines, plot points, works, chapters, and scenes.
- Google sign-in with session management.
- An MCP server that AI tools use to read and edit a world.
- Docker Compose setup, a test suite, CI, and documentation.
