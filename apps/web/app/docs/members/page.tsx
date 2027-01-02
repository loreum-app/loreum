import { PageHeader } from "@/components/page-header";
import {
  Callout,
  DocLink,
  H2,
  H3,
  List,
  P,
  Steps,
  Ui,
} from "@/components/docs/prose";

export const metadata = {
  title: "Members and players",
  description:
    "Invite players and readers to a world, assign characters, keep secrets, and write comments and notes together.",
};

export default function MembersDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Sharing & safety"
        title="Members and players"
        lede="Invite people into a world to play its characters or read it, and decide what each of them sees."
      />

      <H2 id="world-types">World types</H2>
      <P>
        When you create a world, the new-world page asks{" "}
        <Ui>What are you making?</Ui> A template chooses its own answer, and you
        can change it. The answer decides what the app calls the people you
        invite:
      </P>
      <List
        items={[
          <>
            In a <Ui>Story</Ui>, such as a novel series, a film, or a TV series,
            you are the Author, and you invite Readers, who read the world and
            comment. Readers usually play no characters.
          </>,
          <>
            In a <Ui>Tabletop game</Ui>, you are the GM, and you invite Players,
            who each play the characters you give them.
          </>,
          <>
            In a <Ui>Video game</Ui>, you are the Designer, and you invite
            Readers, who read the world and comment, like a story&apos;s.
          </>,
        ]}
      />
      <P>
        The roles work the same way in all three. This guide says GMs and
        players; in a story or a video game, read Authors or Designers, and
        Readers. Inviting other GMs, Authors, or Designers to run the world with
        you needs the Team plan. The owner and GMs with admin rights can change
        the type later on the world&apos;s setup page. Changing it keeps
        everything in the world.
      </P>

      <H2 id="roles">Roles and admin rights</H2>
      <List
        items={[
          <>
            <b>The owner</b> created the world and can do everything in it. Only
            the owner changes people&apos;s roles and admin rights, removes GMs,
            changes the plan, and deletes the world.
          </>,
          <>
            <b>Other GMs</b>, who arrive with the Team plan, edit everything in
            the world, <DocLink href="/docs/writing-together">together</DocLink>{" "}
            with you, and see everything hidden from players. Any GM can mark
            records secret or clear the mark, change the story cutoff and the
            calendar, view the world as one of its players, and add session
            notes to the world.
          </>,
          <>
            <b>GMs with admin rights</b> can also invite and remove players,
            assign characters, turn players&apos; commenting, party notes, and
            AI apps on or off, delete other people&apos;s comments, change the
            world&apos;s visibility, address, and other settings, and export the
            world.
          </>,
          <>
            <b>Players</b> read the world with its secrets hidden, edit only the
            characters assigned to them, and comment and write notes when the
            admins allow it.
          </>,
        ]}
      />
      <P>
        Worlds shared with you are listed under <Ui>Shared with you</Ui> on your
        worlds page, each with its owner&apos;s name. A player who opens a world
        sees a home page with <Ui>My characters</Ui>, <Ui>My notes</Ui>, and{" "}
        <Ui>Recent comments</Ui>, and in a tabletop game, <Ui>Session notes</Ui>
        .
      </P>

      <H2 id="invite">Invite people</H2>
      <P>
        You invite each person by their email address. Loreum emails them a link
        that only someone who receives mail at that address can accept. The
        owner and GMs with admin rights can invite players. Inviting other GMs
        needs the Team plan, and only the owner can do it.
      </P>
      <Steps
        items={[
          <>
            Press <Ui>Invite</Ui> at the top of the world&apos;s Dashboard.
          </>,
          <>
            Under <Ui>Invite as</Ui>, choose <Ui>Player</Ui> or <Ui>GM</Ui>.
          </>,
          <>
            Type their address under <Ui>Email</Ui>. In a tabletop game you can
            choose the player&apos;s <Ui>Character</Ui> now, or{" "}
            <Ui>Assign later</Ui>.
          </>,
          <>
            Choose when the link expires under <Ui>Link expires</Ui> (1, 7, or
            30 days), then choose <Ui>Send invite</Ui>.
          </>,
        ]}
      />
      <P>
        The dialog then says <Ui>Invite sent to</Ui> and the address, and shows
        the link once so you can copy it and send it yourself if the email
        doesn&apos;t arrive. If the server that runs Loreum doesn&apos;t send
        email, the dialog asks you to copy the link and send it.
      </P>
      <P>
        Someone who opens the link sees <Ui>Join</Ui>, the world&apos;s name,
        and the address the invite is for, partly hidden. They can choose{" "}
        <Ui>Create a free account</Ui> there, or <Ui>Sign in to accept</Ui>. If
        Loreum asks them to verify their account&apos;s address, they return to
        the invite afterwards. Joining as a player is free for them.
      </P>
      <P>
        Their account can use another address. If you invite a work address and
        they sign in with a personal Google account, they choose{" "}
        <Ui>Email a code to the invited address</Ui>, type the 6-digit code from
        that email, and join with the account they are signed in to. A code
        works for 10 minutes. The Members page then shows the address of the
        account that joined. If the server that runs Loreum doesn&apos;t send
        email, only an account with the invited address can accept.
      </P>
      <P>
        Pending invites appear on the Members page by address, as{" "}
        <Ui>Invited</Ui>, with when the link expires, and with a note if the
        email couldn&apos;t be sent. Each invite&apos;s actions menu offers{" "}
        <Ui>Resend invite</Ui>, which emails the link again; <Ui>Copy link</Ui>;
        and <Ui>Revoke invite</Ui>, after which the link stops working. Inviting
        an address again also replaces its pending invite. An invite holds a
        player place until it is used, expires, or is revoked, which matters
        once a plan limits the number of players (see{" "}
        <DocLink href="#plan-limits">plan limits</DocLink>).
      </P>
      <P>
        To keep invite emails from being misused, an account can send 30 a day
        and an address can receive 3 a day, and 10 invite codes. One account can
        ask for 10 codes a day, 5 of them to the same address.
      </P>

      <H2 id="members-page">The Members page</H2>
      <P>
        <Ui>Members</Ui>, under <Ui>Settings</Ui> in the world sidebar, lists
        everyone in the world and every pending invite, with each person&apos;s
        role, characters, rights, and status. Everyone in the world can open it,
        and players find it in the sidebar itself. Those who can&apos;t change
        anything see who to ask.
      </P>
      <P>Each person&apos;s actions menu offers what your role allows:</P>
      <List
        items={[
          <>
            <Ui>Assign characters</Ui> for a player (admins).
          </>,
          <>
            <Ui>Make Player</Ui>, <Ui>Turn admin rights on</Ui>, or{" "}
            <Ui>Turn admin rights off</Ui> for a GM (the owner).{" "}
            <Ui>Make GM</Ui> for a player needs the Team plan.
          </>,
          <>
            <Ui>Remove from world</Ui> (admins for players, the owner for GMs).
            The person loses access, their characters stay in the world, and
            their past changes stay in its history.
          </>,
          <>
            <Ui>View as</Ui> and the player&apos;s name, for any GM (see{" "}
            <DocLink href="#view-as">view as a player</DocLink>).
          </>,
        ]}
      />
      <P>
        The <Ui>Rights</Ui> column lists what each player can do and has a
        GM&apos;s <Ui>Admin rights</Ui> switch, which only the owner changes.
      </P>
      <P>
        Everyone except the owner can choose <Ui>Leave this world</Ui> at the
        bottom of the page. Coming back takes a new invite.
      </P>
      <P>
        When someone leaves or is removed, their API keys and AI apps stop
        working in the world for good. Someone who comes back makes new ones. If
        they were writing, the page shows them the words that weren&apos;t
        saved, so that they can copy them.
      </P>
      <P>
        Only the owner sees the plan, its seats, and its price. GMs with admin
        rights see how many player places are left.
      </P>

      <H2 id="emails">Emails about a world</H2>
      <P>
        Loreum emails you when something happens in a world while you&apos;re
        away: at most one email an hour for each world, and none about what
        happened before you last opened it. The email gives counts and a link,
        and never names a record or quotes a comment.
      </P>
      <P>
        Under <Ui>Email notifications</Ui> on your account page, choose for each
        world:
      </P>
      <List
        items={[
          <>
            <Ui>Everything</Ui>: other people&apos;s changes, all comments in
            worlds you write in, and what <Ui>Replies to me</Ui> covers. Owners
            and GMs start with this.
          </>,
          <>
            <Ui>Replies to me</Ui>: replies in comment threads you wrote in,
            from your first comment there on, and records shared with you.
            Players start with this.
          </>,
          <>
            <Ui>Nothing</Ui>. Every email also has a link that turns off that
            world&apos;s emails without signing in.
          </>,
        ]}
      />

      <H2 id="setup">Game setup</H2>
      <P>
        <Ui>Game setup</Ui>, under <Ui>Settings</Ui> in the world sidebar (
        <Ui>Reader setup</Ui> in a story or a video game), has everything that
        decides what players see and can do. Changes save as you make them, and
        everything except the wiki&apos;s sheets needs admin rights.
      </P>
      <List
        items={[
          <>The world&apos;s type.</>,
          <>
            In a tabletop game, whether players see{" "}
            <Ui>Each other&apos;s character sheets</Ui> (on at first) and{" "}
            <Ui>NPC sheets</Ui> (off at first). An NPC is any character with no
            player. With NPC sheets off, players see an NPC&apos;s page and
            summary but not their stats. To hide an NPC completely until the
            party meets them, mark them secret. If a value on a player&apos;s
            own sheet is calculated from an NPC&apos;s stats, the player sees it
            blank while NPC sheets are off.
          </>,
          <>
            Whether <Ui>Players can see the storyboard</Ui> (off at first). In a
            story or a video game the switch is{" "}
            <Ui>Readers can see the storyboard</Ui>. See{" "}
            <DocLink href="#storyboard">The storyboard</DocLink>.
          </>,
          <>
            Which other types&apos; sheets, such as creatures, players and the
            public wiki see. If the world is published, players can also read
            whatever its wiki shows.
          </>,
          <>
            In a tabletop game, the players&apos; present: the event or date
            your players have reached. See{" "}
            <DocLink href="#who-knows">Who knows a secret</DocLink>.
          </>,
          <>Where the story cutoff is.</>,
          <>
            Each player&apos;s <Ui>Comment</Ui>, <Ui>Party notes</Ui>, and{" "}
            <Ui>AI apps</Ui> switches, and a <Ui>View as</Ui> button to check
            what they see. A new player starts with <Ui>AI apps</Ui> off.
          </>,
        ]}
      />

      <H2 id="characters">Assign characters</H2>
      <P>
        A player edits the characters assigned to them. To assign them, open the
        player&apos;s actions menu on the Members page, choose{" "}
        <Ui>Assign characters</Ui>, tick their characters, and choose{" "}
        <Ui>Save</Ui>. A character can have more than one player, and the dialog
        shows who else plays each one. GMs can still edit every character.
      </P>

      <H2 id="what-players-see">What players see</H2>
      <P>
        Players read the world by the same rules as the{" "}
        <DocLink href="/docs/public-wiki">public wiki</DocLink>, whether the
        world is published or private:
      </P>
      <List
        items={[
          "Records marked secret are left out, and so is a relationship while either of its ends is hidden.",
          "Secret other names, secret status changes, and every record's Secrets field are left out.",
          "What the story cutoff hides is left out.",
          "The style guide and the world's settings are left out, and so is the storyboard unless you turn it on for them.",
          "In a tabletop game, players see each other's character sheets, and not NPCs' sheets, unless the GM changes that in Game setup. Where a sheet is hidden, its summary fields still show.",
          "Other types' sheets, and every sheet in other worlds, follow the type's Show the sheet on the public wiki switch.",
        ]}
      />
      <P>
        Players also see their own characters in full, including the
        characters&apos; Secrets field and whole sheet, even when a character is
        marked secret. A player&apos;s <Ui>History</Ui> shows only their own
        changes.
      </P>

      <H3 id="storyboard">The storyboard</H3>
      <P>
        Players and readers see no plotlines, works, chapters, or scenes until
        you turn on <Ui>Players can see the storyboard</Ui> (or{" "}
        <Ui>Readers can see the storyboard</Ui>) in the setup page. They can
        then read what the public wiki shows of the story, in a private world
        too, and can&apos;t change any of it:
      </P>
      <List
        items={[
          "Plotlines with their plot points, works with their chapters, and each scene's summary, characters, places, and event.",
          "A scene's text, only when you publish the work's manuscript.",
          "No secret record, and nothing past the story cutoff. This is the same for everyone, so a secret you have told one player still doesn't show in the story.",
          "None of your notes, style notes, draft statuses, word goals, plot structures, or history.",
        ]}
      />
      <P>
        Search, links, maps, and a player&apos;s AI apps follow the same switch.
        When you turn it off, the storyboard is closed from their next request
        on.
      </P>

      <H2 id="what-players-edit">What players edit</H2>
      <P>
        On a character assigned to them, a player can edit the name, summary,
        description, backstory, Secrets field, other names, custom fields and
        sheet values, and the character&apos;s pictures. They can undo their own
        changes from <Ui>History</Ui>, including renames.
      </P>
      <P>
        Pictures a player uploads count toward the owner&apos;s storage. A
        player can upload up to 16 MB a day of pictures that aren&apos;t in a
        gallery, such as pictures shown in a character&apos;s backstory;
        pictures in their characters&apos; galleries don&apos;t count toward it.
      </P>
      <P>
        Status changes, relationships, which events the character takes part in,
        who knows the character, the character&apos;s type, and deleting the
        character stay with the GMs. A player can ask for those changes in a{" "}
        <DocLink href="#comments">comment</DocLink>.
      </P>

      <H2 id="secrets">Secrets</H2>
      <P>
        Any GM can mark a whole character, location, organization or other
        entity, lore article, timeline event, era, or relationship secret. In
        its create or edit form, set <Ui>Who knows this?</Ui> to <Ui>Secret</Ui>
        . A secret record is hidden from players and the public wiki, and the
        workspace shows a <Ui>Secret</Ui> badge beside it so GMs can tell.
        Setting it to <Ui>Everyone</Ui> shows the record to players and wiki
        readers again.
      </P>
      <P>
        Other names and status changes can be secret on their own, and every
        character, location, and organization has a Secrets field for notes only
        GMs and the character&apos;s players read.
      </P>

      <H2 id="who-knows">Who knows a secret</H2>
      <P>
        <Ui>Who knows this?</Ui> also takes the characters who know the secret,
        each with an optional event they know it from and a note. You can name
        them while you create the record or later. In a tabletop game, a
        character&apos;s player can read what the character knows, and you can
        share a secret with all players or with one player directly. In other
        worlds the list records who knows what in the story, and readers still
        can&apos;t see the secret.
      </P>
      <P>
        A character&apos;s page lists every secret they know under{" "}
        <Ui>Knows</Ui>, for GMs only.
      </P>
      <P>
        To prepare a reveal, choose the event a character knows the secret from,
        and set the players&apos; present in <Ui>Game setup</Ui>. The reveal
        starts when the players&apos; present reaches that event. While no
        players&apos; present is set, every reveal has already started.
      </P>

      <H2 id="secret-sections">Secret sections</H2>
      <P>
        Part of a text can be secret while the rest stays open. This works in
        the description and backstory of characters, locations, and other
        entities, in lore articles, and in event descriptions. An entity&apos;s
        Notes are for you and your co-authors, so players and wiki readers never
        read them or a secret section in them. A section that leaves Notes for
        another text is shared with nobody until you share it. Select the
        paragraphs in the editor and choose <Ui>Make secret section</Ui> in the
        toolbar. GMs see the section tinted, and players and wiki readers see
        the text without it and without a sign that something is missing.
      </P>
      <P>
        Once the text is saved, choose who knows the section with the button on
        the section itself. Changes there save as you make them. What you copy,
        cut, or drag out of a section stays secret in a new section, which
        nobody knows until you share it. To let everyone read a section, put the
        cursor in it and choose <Ui>Make ordinary text</Ui>.
      </P>

      <H2 id="view-as">View as a player</H2>
      <P>
        Any GM can check what a player sees. On the Members page, open the
        player&apos;s actions menu and choose <Ui>View as</Ui> and their name.
        The workspace then shows the world as that player reads it, pictures
        included, under a bar that says <Ui>Viewing as</Ui> and the
        player&apos;s name and characters. You see the same buttons and forms as
        the player, but nothing you do is saved. Their private notes stay
        hidden, and the pages that list notes say so. Choose <Ui>Stop</Ui> in
        the bar to return to your own view.
      </P>
      <P>
        In a tabletop game, you can choose an event in the bar to see which
        secrets the player knows once the story reaches it. Without one, the
        view uses the players&apos; present.
      </P>

      <H2 id="comments">Comments</H2>
      <P>
        Members can comment on characters, locations, organizations, other
        entities, and lore articles, in the <Ui>Comments</Ui> section of their
        pages in the workspace and on the wiki, and on timeline events in the
        workspace. Only signed-in members of the world see comments; other wiki
        readers don&apos;t. Comments stay out of the world&apos;s history.
      </P>
      <P>
        Under <Ui>Who reads this comment</Ui>, choose who reads a new comment:
      </P>
      <List
        items={[
          <>
            <Ui>To the table</Ui> (<Ui>To everyone</Ui> in a story or a video
            game): everyone who can read the record.
          </>,
          <>
            <Ui>To the GM only</Ui> (<Ui>To the authors only</Ui> in a story,{" "}
            <Ui>To the designers only</Ui> in a video game): the owner and GMs,
            the writer, and the writer of the comment it answers, so a player
            sees the GM&apos;s reply to their question.
          </>,
        ]}
      />
      <P>
        Anyone who can comment can <Ui>Reply</Ui>, and the writer can{" "}
        <Ui>Edit</Ui> or <Ui>Delete</Ui> their comment. The writer and the GMs
        can <Ui>Resolve</Ui> a thread and <Ui>Reopen</Ui> it. Admins can delete
        anyone&apos;s comment or shared note, and can turn commenting off for a
        player with the <Ui>Comment</Ui> switch in Game setup; the player can
        still read the comments.
      </P>

      <H2 id="notes">Notes</H2>
      <P>
        <Ui>Notes</Ui> in the world sidebar holds notes written by the people in
        the world. Choose <Ui>New note</Ui>, give it a <Ui>Title</Ui>, write the{" "}
        <Ui>Note</Ui>, and choose <Ui>Who reads it</Ui>:
      </P>
      <List
        items={[
          <>
            <Ui>Only you</Ui>: a private note. Nobody else reads it, including
            the owner and the GMs.
          </>,
          <>
            <Ui>You and the GMs</Ui> (<Ui>You and the authors</Ui> in a story,{" "}
            <Ui>You and the designers</Ui> in a video game).
          </>,
          <>
            <Ui>The party</Ui> (<Ui>Everyone in the world</Ui> in a story or a
            video game): everyone in the world reads it. Admins can turn a
            player&apos;s party notes off with the <Ui>Party notes</Ui> switch.
          </>,
        ]}
      />
      <P>
        Notes stay out of the world&apos;s history and never change its records.
        The list can show <Ui>All</Ui> notes or <Ui>Mine</Ui>, and in a tabletop
        game, <Ui>Sessions</Ui>.
      </P>

      <H3 id="session-notes">Session notes</H3>
      <P>
        A session note is a note about a timeline event, such as the night the
        party reached the city. Choose the event under <Ui>Session about</Ui>{" "}
        and the real-world date under <Ui>Played on</Ui>. A party session note
        lets the whole table write up a session together.
      </P>
      <P>
        Only the writer of a note can edit it, except a party session note,
        which anyone who may write party notes can edit. The writer can delete
        their note, and the owner and GMs with admin rights can delete any note
        written to the GMs or the party.
      </P>
      <P>
        A GM can copy a session note into the world with <Ui>Add to</Ui> the
        event&apos;s description, or <Ui>Add as a lore article</Ui>. The copy is
        an ordinary edit of the world, saved in its history, and the note then
        links to it.
      </P>

      <H3 id="download-notes">Download your notes</H3>
      <P>
        <Ui>Download my notes</Ui> on the Notes page saves every note you wrote
        in the world as a JSON file. A world&apos;s export, which admins make,
        includes its comments, the notes written for the GMs or the party, and
        the private notes of the person exporting, and leaves out everyone
        else&apos;s private notes. If an account is deleted, its private notes
        are deleted with it.
      </P>

      <H2 id="ai">AI apps and API keys</H2>
      <P>
        GMs can connect an AI app to the world over{" "}
        <DocLink href="/docs/mcp">MCP</DocLink> and make{" "}
        <DocLink href="/docs/api-keys">API keys</DocLink> the same way the owner
        does. A player can too while their <Ui>AI apps</Ui> switch in Game setup
        is on, and their AI app reads the world as they do and edits only their
        characters. When an admin turns the switch off, the player&apos;s API
        keys and AI apps stop working in that world at once. The page for
        connecting an AI app lists the worlds you belong to where you can
        connect one. The world&apos;s{" "}
        <DocLink href="/docs/change-history">history</DocLink> names the person
        behind each change, including changes made with their API keys and AI
        apps. A member who is read-only because of the owner&apos;s plan can
        still connect an AI app, which then only reads.
      </P>

      <H2 id="plan-limits">Plan limits</H2>
      <P>
        Players join free whatever the plan. The owner&apos;s plan sets these
        limits for all their worlds:
      </P>
      <List
        items={[
          "Free: up to 3 players in each world, and no GMs.",
          "Pro: up to 10 players in each world, and no GMs.",
          "Team: GMs besides the owner, each using one paid seat, and 10 players in each world for each seat. The owner takes the first seat, and a GM counts once however many of the owner's worlds they help with.",
        ]}
      />
      <P>
        Places held by pending invites count toward the player limit. The{" "}
        <DocLink href="/pricing">pricing page</DocLink> has the prices.
      </P>
      <P>
        Every player who joined a world before plans went on sale is
        grandfathered: they never count toward a plan&apos;s limits and never
        become read-only. A grandfathered member whose role the owner changes
        counts from then on.
      </P>

      <H3 id="over-the-limit">When a plan stops covering everyone</H3>
      <P>
        If the owner&apos;s plan stops covering everyone in their worlds, for
        example after a downgrade, the Members page shows a notice with the date
        30 days ahead. Until then, the owner can choose who stays active with{" "}
        <Ui>Keep active</Ui> in each person&apos;s actions menu. On that date,
        the members past the plan&apos;s limits become read-only, starting with
        the people who joined most recently. Read-only members can read the
        world but can&apos;t edit it, comment, or write notes. No one is
        removed, and adding seats or changing the plan makes everyone active
        again.
      </P>
      <Callout title="Read-only worlds">
        A world can also become read-only for everyone when the owner&apos;s
        plan covers fewer worlds than they have. Nobody can then edit it,
        comment, or write notes. That notice works the same way, and the owner
        chooses which world stays editable. A read-only world can still be made
        private.
      </Callout>
    </>
  );
}
