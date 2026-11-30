import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { docSections } from "@/components/docs/nav";
import { DocLink, H2, P, Steps, Ui } from "@/components/docs/prose";

export const metadata = { title: "Overview" };

export default function DocsOverviewPage() {
  return (
    <>
      <PageHeader
        eyebrow="Documentation"
        title="Build, connect, and share your world."
        lede="Loreum keeps the canon of a fictional world as connected records: entities, relationships, timeline events, lore, and story structure. These pages explain each part and how to connect an AI client to it."
      />

      <H2 id="quick-start">Quick start</H2>
      <Steps
        items={[
          <>
            <DocLink href="/auth/signup">Create an account</DocLink>, then
            create a project from <Ui>Projects</Ui>. A project holds one world.
          </>,
          <>
            Add a few characters, locations, and organizations from the project
            sidebar. Every entity has a summary, a description, a backstory,
            notes, tags, and a private secrets field.
          </>,
          <>
            Link them on the <Ui>Relationships</Ui> page, place events on the{" "}
            <Ui>Timeline</Ui>, and write articles in <Ui>Lore</Ui>.
          </>,
          <>
            Optional: plan the story in the <Ui>Storyboard</Ui>, publish the
            world as a <DocLink href="/docs/public-wiki">public wiki</DocLink>,
            or <DocLink href="/docs/mcp">connect an AI client</DocLink> over
            MCP.
          </>,
        ]}
      />

      <H2 id="sections">All topics</H2>
      <P>Pick a topic, or use the filter in the sidebar.</P>
      <div className="mt-6 space-y-8">
        {docSections.map((section) => (
          <div key={section.title}>
            <p className="eyebrow text-muted-foreground">{section.title}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {section.pages
                .filter((page) => page.href !== "/docs")
                .map((page) => (
                  <Link
                    key={page.href}
                    href={page.href}
                    className="rounded-xl border bg-card p-4 transition-[border-color,box-shadow] hover:border-signal/60 hover:shadow-[0_18px_40px_-28px_var(--signal)]"
                  >
                    <span className="font-display font-semibold tracking-[-0.02em]">
                      {page.title}
                    </span>
                    <span className="mt-1 block text-sm leading-relaxed text-muted-foreground">
                      {page.summary}
                    </span>
                  </Link>
                ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
