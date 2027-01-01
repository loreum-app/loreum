import { PageHeader } from "@/components/page-header";
import { Code, DocLink, H2, List, P, Ui } from "@/components/docs/prose";

export const metadata = { title: "Lore" };

export default function LoreDocsPage() {
  return (
    <>
      <PageHeader
        eyebrow="Building your world"
        title="Lore"
        lede="Your world bible: articles on history, religion, magic, institutions, and anything else that isn't a single entity."
      />

      <H2 id="articles">Articles</H2>
      <P>
        An article has a title, a body written in Markdown, a category, an
        optional infobox, and tags. Open the body with a short summary: the
        article page shows the text before the first heading as its lead. Each{" "}
        <Code>##</Code> heading starts a section and each <Code>###</Code>{" "}
        heading a subsection, and the page lists them as its contents. The
        infobox holds short facts as label and value pairs, such as{" "}
        <Ui>Founded</Ui> and <Ui>Year 412</Ui>, shown beside the article. A
        value can link to a record with <Code>[[...]]</Code>, like the body
        text, and the linked record lists the article under <Ui>Linked from</Ui>
        .
      </P>

      <H2 id="categories">Categories</H2>
      <P>
        Categories group articles on the <Ui>Lore</Ui> page, in an order you
        choose. Use <Ui>New category</Ui> to add one, and the menu beside a
        category to rename it, move it up or down, or delete it. Deleting a
        category keeps its articles and leaves them uncategorized. To move an
        article, pick another category from the menu on its row, or change the
        category while editing the article. Typing a new name in the category
        picker creates that category when you save.
      </P>

      <H2 id="nesting">Sub-articles</H2>
      <P>
        Any article can have a parent article, so a page on the Ember Choir can
        sit under a page on religions of the Reach. The parent page lists its
        sub-articles, and the sub-article shows its parents in its breadcrumb.
        On the <Ui>Lore</Ui> page, a sub-article appears indented under its
        parent when both are in the same category. A sub-article can have a
        category of its own; it then appears in that category, marked with the
        article it belongs to. An article can&apos;t be placed under one of its
        own sub-articles.
      </P>

      <H2 id="entities">Linked entities</H2>
      <P>
        Connect the characters, places, and organizations an article is about.
        The article lists them, and each entity page links back to the articles
        that mention it.
      </P>

      <H2 id="unlinked-names">Find names without a link</H2>
      <P>
        Choose <Ui>Tools</Ui>, then <Ui>Unlinked names</Ui> to see names in your
        writing that match a record but don&apos;t link to it. To search for one
        record, use <Ui>Names without a link</Ui> on its page.
      </P>
      <List
        items={[
          <>
            <Ui>Link all</Ui> skips names that several records share, secret
            names, places Loreum is less sure about, and places with a warning.
            You can link those one by one.
          </>,
          <>
            Loreum warns you when players or wiki readers can read the text but
            not the record or the name, because a link could tell them who is
            meant.
          </>,
          <>
            <Ui>Not this one</Ui> stops suggesting that place, and{" "}
            <Ui>Never</Ui> stops suggesting that name for the record, in any
            text. This applies to every author. You can change it under{" "}
            <Ui>Names left unlinked</Ui>.
          </>,
          <>
            A name can&apos;t be linked if it has square brackets or another
            record of the same type has it too.
          </>,
        ]}
      />

      <H2 id="ai">From an AI client</H2>
      <List
        items={[
          <>
            <Code>list_lore_articles</Code> finds articles by category, title,
            or linked entity, and <Code>get_lore_article</Code> returns one in
            full.
          </>,
          <>
            <Code>lore</Code> creates and updates articles, including their
            category, parent article, and infobox, and creates, renames, and
            reorders categories. <Code>delete</Code> removes articles and
            categories.
          </>,
          <>
            <Code>list_lore_categories</Code> shows the categories in order.
          </>,
        ]}
      />
      <P>
        See the <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
