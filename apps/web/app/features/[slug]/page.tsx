import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BookOpen } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { AuthCta } from "@/components/landing/auth-cta";
import { secondaryCta } from "@/components/landing/cta-styles";
import { featureBySlug, features } from "@/components/features/data";
import { FeatureFigure } from "@/components/features/figures";

export const dynamicParams = false;

export function generateStaticParams() {
  return features.map((feature) => ({ slug: feature.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const feature = featureBySlug((await params).slug);
  if (!feature) return {};
  return {
    title: `${feature.title} · Loreum`,
    description: feature.lede,
    openGraph: {
      title: `${feature.title} · Loreum`,
      description: feature.summary,
    },
  };
}

function SectionHeading({
  n,
  eyebrow,
  title,
}: {
  n: string;
  eyebrow: string;
  title: string;
}) {
  return (
    <div>
      <p className="eyebrow text-muted-foreground">
        <span className="mr-3 text-signal">{n}</span>
        {eyebrow}
      </p>
      <h2 className="mt-4 text-[clamp(1.75rem,3vw,2.5rem)] leading-[1.1] tracking-[-0.03em]">
        {title}
      </h2>
    </div>
  );
}

export default async function FeaturePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const feature = featureBySlug((await params).slug);
  if (!feature) notFound();

  const related = feature.related
    .map((slug) => featureBySlug(slug))
    .filter((item) => item !== undefined);

  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <nav
        aria-label="Breadcrumb"
        className="mb-8 text-sm text-muted-foreground"
      >
        <Link href="/features" className="hover:text-foreground">
          Features
        </Link>
        <span aria-hidden className="mx-2">
          /
        </span>
        <span className="text-foreground">{feature.title}</span>
      </nav>

      <div className="grid items-center gap-12 lg:grid-cols-12 lg:gap-16">
        <div className="lg:col-span-5">
          <PageHeader
            eyebrow={feature.title}
            title={feature.headline}
            lede={feature.lede}
          />
        </div>
        <div className="lg:col-span-7">
          <FeatureFigure slug={feature.slug} />
        </div>
      </div>

      <section className="mt-24 border-t pt-16 sm:mt-32">
        <SectionHeading n="01" eyebrow="Capabilities" title="What you can do" />
        <ul className="mt-10 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {feature.capabilities.map((capability) => (
            <li key={capability.title} className="bg-card p-6">
              <span
                aria-hidden
                className="block size-1.5 rounded-[1px] bg-signal"
              />
              <h3 className="mt-4 text-lg tracking-[-0.02em]">
                {capability.title}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {capability.body}
              </p>
            </li>
          ))}
        </ul>
      </section>

      {feature.howItWorks && (
        <section className="mt-24 border-t pt-16">
          <SectionHeading
            n="02"
            eyebrow="Getting started"
            title="How it works"
          />
          <ol className="mt-10 grid gap-10 sm:grid-cols-3">
            {feature.howItWorks.map((step, i) => (
              <li key={step}>
                <span className="flex size-10 items-center justify-center rounded-lg border border-signal/60 font-mono text-sm text-signal shadow-[0_0_20px_-6px_var(--signal)]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <p className="mt-5 max-w-[34ch] leading-relaxed text-muted-foreground">
                  {step}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="mt-24 grid gap-12 border-t pt-16 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className="eyebrow text-muted-foreground">Documentation</p>
          <Link
            href={feature.docs.href}
            className="group mt-4 flex items-center gap-3 rounded-xl border bg-card p-5 transition-colors hover:bg-muted/50"
          >
            <BookOpen className="size-5 shrink-0 text-muted-foreground" />
            <span className="flex-1">
              <span className="block font-medium">{feature.docs.label}</span>
              <span className="text-sm text-muted-foreground">
                Step-by-step guide in the docs
              </span>
            </span>
            <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
        <div className="lg:col-span-8">
          <p className="eyebrow text-muted-foreground">Related features</p>
          <ul className="mt-4 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3">
            {related.map((item) => (
              <li key={item.slug} className="bg-card">
                <Link
                  href={`/features/${item.slug}`}
                  className="flex h-full flex-col gap-3 p-5 transition-colors hover:bg-muted/50"
                >
                  <item.icon className="size-4 text-muted-foreground" />
                  <span className="font-medium">{item.title}</span>
                  <span className="text-sm text-muted-foreground">
                    {item.summary}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mt-24 border-t pt-16 text-center">
        <h2 className="mx-auto max-w-[20ch] text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] tracking-[-0.035em]">
          Start keeping the record of your world.
        </h2>
        <p className="mx-auto mt-4 max-w-lg leading-relaxed text-muted-foreground">
          Free to start, no card required.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <AuthCta />
          <Link href="/features" className={secondaryCta}>
            All features
          </Link>
        </div>
      </section>
    </div>
  );
}
