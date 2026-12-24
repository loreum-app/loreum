import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { DISCORD_INVITE_URL } from "@/lib/community";

export const metadata: Metadata = { title: "Privacy policy · Loreum" };

const sections = [
  {
    id: "what-we-collect",
    title: "What we collect",
    body: (
      <>
        <p>
          When you sign in with Google, Discord, or LinkedIn, we receive your
          email address, whether that service has verified it, your display
          name, and your profile picture. We store this to identify your
          account. We do not access your contacts, calendar, messages, or any
          other data from those services.
        </p>
        <p className="mt-3">
          We store the content you create: worlds, entities, relationships,
          timeline events, lore articles, and storyboard data. This is your
          world data and it belongs to you.
        </p>
        <p className="mt-3">
          We store when you last opened each world, so that Loreum doesn&apos;t
          email you about something you have already had the chance to see.
        </p>
      </>
    ),
  },
  {
    id: "how-we-use-it",
    title: "How we use it",
    body: (
      <>
        <p>
          Your account data is used to authenticate you and display your
          profile. Your world data is used to provide the Loreum service,
          including storing, rendering, and serving your content.
        </p>
        <p className="mt-3">
          If you enable a public wiki, the content you mark as public is
          accessible to anyone with the URL. The secrets field on entities is
          never included in public views.
        </p>
        <p className="mt-3">
          We email you about worlds you own or belong to. You choose what you
          are emailed about on your account page, and every such email has a
          link that turns them off.
        </p>
      </>
    ),
  },
  {
    id: "ai-features",
    title: "AI features",
    body: (
      <>
        <p>
          If you use in-app AI features (Pro/Team), your world data is sent to
          third-party AI providers (e.g., Anthropic, OpenAI) to process your
          requests. We do not use your data to train AI models. We do not share
          your data with AI providers for any purpose other than fulfilling your
          specific request.
        </p>
        <p className="mt-3">
          If you use the MCP server with your own AI provider, your data goes
          directly from the MCP server to your chosen provider. Loreum does not
          intermediate or log those requests.
        </p>
      </>
    ),
  },
  {
    id: "data-storage",
    title: "Data storage",
    body: (
      <>
        <p>
          Your data is stored in PostgreSQL databases. File uploads are stored
          on Cloudflare R2. Sessions are managed via Redis. All data is
          encrypted in transit (HTTPS). Database backups are encrypted at rest.
        </p>
      </>
    ),
  },
  {
    id: "data-export-and-deletion",
    title: "Data export and deletion",
    body: (
      <>
        <p>
          You can export your world data as JSON or markdown at any time. You
          can delete your account and all associated data by contacting us.
          Deletion is permanent and irreversible.
        </p>
      </>
    ),
  },
  {
    id: "cookies",
    title: "Cookies",
    body: (
      <>
        <p>
          We use httpOnly session cookies for authentication and CSRF
          protection. We do not use tracking cookies, analytics pixels, or
          third-party advertising cookies.
        </p>
      </>
    ),
  },
  {
    id: "third-parties",
    title: "Third parties",
    body: (
      <>
        <p>
          We use Google, Discord, and LinkedIn for sign-in, Cloudflare for CDN
          and file storage, and Stripe for payment processing (Pro/Team). We do
          not sell, share, or monetize your data in any other way.
        </p>
      </>
    ),
  },
  {
    id: "open-source",
    title: "Open source",
    body: (
      <>
        <p>
          Loreum is open source (AGPL-3.0). You can inspect exactly what data we
          collect and how we handle it by reading the source code. If you
          prefer, you can self-host and keep all data on your own
          infrastructure.
        </p>
      </>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: (
      <>
        <p>
          For privacy questions or data deletion requests, reach out via{" "}
          <a href={DISCORD_INVITE_URL} className="text-foreground underline">
            Discord
          </a>{" "}
          or open an issue on{" "}
          <a
            href="https://github.com/loreum-app/loreum"
            className="text-foreground underline"
          >
            GitHub
          </a>
          .
        </p>
      </>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Legal"
        title="Privacy policy"
        lede="Last updated: April 2026"
      />

      <div className="mt-14 grid gap-12 lg:grid-cols-12">
        <nav aria-label="Sections" className="hidden lg:col-span-3 lg:block">
          <div className="sticky top-24">
            <p className="eyebrow text-muted-foreground">On this page</p>
            <ul className="mt-4 space-y-1 border-l">
              {sections.map((section) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="-ml-px block border-l border-transparent py-1 pl-4 text-sm text-muted-foreground transition-colors hover:border-signal hover:text-foreground"
                  >
                    {section.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>

        <div className="max-w-[70ch] divide-y border-y lg:col-span-9">
          {sections.map((section, i) => (
            <section
              key={section.id}
              id={section.id}
              className="scroll-mt-24 py-8"
            >
              <h2 className="text-xl tracking-[-0.02em]">
                <span className="eyebrow mr-3 align-middle text-signal-text">
                  {String(i + 1).padStart(2, "0")}
                </span>
                {section.title}
              </h2>
              <div className="mt-3 leading-relaxed text-muted-foreground [&_a]:text-foreground [&_a]:underline [&_a]:decoration-signal [&_a]:underline-offset-4">
                {section.body}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
