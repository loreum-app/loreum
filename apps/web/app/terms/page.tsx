import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { DISCORD_INVITE_URL, SUPPORT_EMAIL } from "@/lib/community";

export const metadata: Metadata = { title: "Terms of service · Loreum" };

const sections = [
  {
    id: "the-basics",
    title: "The basics",
    body: (
      <>
        <p>
          Loreum is a worldbuilding and story planning platform. By using it,
          you agree to these terms. If you don&apos;t agree, don&apos;t use the
          service.
        </p>
      </>
    ),
  },
  {
    id: "your-content",
    title: "Your content",
    body: (
      <>
        <p>
          You own everything you create on Loreum. Your characters, worlds,
          lore, and stories. All yours. We do not claim any ownership or license
          over your content beyond what&apos;s necessary to operate the service
          (storing it, displaying it, backing it up).
        </p>
        <p className="mt-3">
          If you set a world to Public, you&apos;re choosing to make that
          content viewable by anyone. You can change visibility back to Private
          at any time.
        </p>
      </>
    ),
  },
  {
    id: "acceptable-use",
    title: "Acceptable use",
    body: (
      <>
        <p>Don&apos;t use Loreum to:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Host or distribute illegal content</li>
          <li>Harass, abuse, or threaten others</li>
          <li>
            Attempt to access other users&apos; data without authorization
          </li>
          <li>
            Use automated tools to scrape or overload the service (the API has
            rate limits for a reason)
          </li>
          <li>Resell access to the service without permission</li>
        </ul>
        <p className="mt-3">
          We reserve the right to suspend accounts that violate these terms.
        </p>
      </>
    ),
  },
  {
    id: "accounts",
    title: "Accounts",
    body: (
      <>
        <p>
          You sign in with a Google, Discord, or LinkedIn account. You&apos;re
          responsible for maintaining the security of each account you link. One
          person, one account. Don&apos;t share credentials.
        </p>
      </>
    ),
  },
  {
    id: "paid-plans",
    title: "Paid plans",
    body: (
      <>
        <p>
          Pro and Team plans are billed monthly or yearly through Stripe and
          renew by themselves. You can cancel at any time on your account page,
          and your plan stays active until the end of the period you paid for.
          Prices are in US dollars, and sales tax or VAT is added where it
          applies.
        </p>
        <p className="mt-3">
          You can get a full refund within 14 days of your first payment or of a
          yearly renewal, and within 3 days of a monthly renewal. We don&apos;t
          give other refunds, except where the law requires it. To ask for one,
          write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
        </p>
        <p className="mt-3">
          If you dispute a payment with your bank, your plan ends right away.
        </p>
        <p className="mt-3">
          We may change pricing with 30 days notice. Existing subscribers keep
          their current rate until their next renewal after the notice period.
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
          You can connect your own AI app to your worlds. AI can produce
          inaccurate, inappropriate, or unexpected results, and it can change
          your world. You&apos;re responsible for checking what it writes.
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
          The Loreum platform is open source under AGPL-3.0. You may self-host
          the software under the terms of that license. These Terms of Service
          apply specifically to the hosted service at loreum.app, not to
          self-hosted instances.
        </p>
      </>
    ),
  },
  {
    id: "availability",
    title: "Availability",
    body: (
      <>
        <p>
          We aim for high availability but don&apos;t guarantee uptime. The
          service may be temporarily unavailable for maintenance, updates, or
          due to circumstances beyond our control. We&apos;ll do our best to
          give notice for planned downtime.
        </p>
      </>
    ),
  },
  {
    id: "liability",
    title: "Liability",
    body: (
      <>
        <p>
          Loreum is provided &quot;as is&quot; without warranty. We&apos;re not
          liable for data loss, downtime, or any damages arising from use of the
          service. You should export your data regularly as a backup.
        </p>
      </>
    ),
  },
  {
    id: "changes",
    title: "Changes",
    body: (
      <>
        <p>
          We may update these terms. Significant changes will be announced via
          the platform or email. Continued use after changes constitutes
          acceptance.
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
          Questions about these terms, a payment, or your account? Write to{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. You can also
          find us on{" "}
          <a href={DISCORD_INVITE_URL} className="text-foreground underline">
            Discord
          </a>{" "}
          or{" "}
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

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Legal"
        title="Terms of service"
        lede="Last updated: January 2027"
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
