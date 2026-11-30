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
        An article has a title, a body written in Markdown, a category, and
        tags. Categories group articles on the <Ui>Lore</Ui> page; tags are
        shared with the rest of the project.
      </P>

      <H2 id="nesting">Nesting</H2>
      <P>
        Any article can have a parent article, so a page on the Ember Choir can
        sit under a page on religions of the Reach. The parent page lists its
        child articles. An article can&apos;t be placed under one of its own
        descendants.
      </P>

      <H2 id="entities">Linked entities</H2>
      <P>
        Connect the characters, places, and organizations an article is about.
        The article lists them, and each entity page links back to the articles
        that mention it.
      </P>

      <H2 id="ai">From an AI client</H2>
      <List
        items={[
          <>
            <Code>list_lore_articles</Code> finds articles by category, title,
            or linked entity, and <Code>get_lore_article</Code> returns one in
            full.
          </>,
          <>
            <Code>create_lore_article</Code>, <Code>update_lore_article</Code>,
            and <Code>delete_lore_article</Code> change them.
          </>,
        ]}
      />
      <P>
        See the <DocLink href="/docs/mcp/tools">tool reference</DocLink>.
      </P>
    </>
  );
}
