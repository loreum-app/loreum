import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GeneratorCards } from "@/components/generators/generator-cards";
import { GeneratorTool } from "@/components/generators/generator-tool";
import { PageHeader } from "@/components/page-header";
import { generatorAt, versionFrom } from "@/lib/generators";
import {
  ADD_PARAM,
  choicesFrom,
  toQuery,
  VERSION_PARAM,
} from "@/lib/generators/result";

interface GeneratorPageProps {
  params: Promise<{ kind: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({
  params,
}: GeneratorPageProps): Promise<Metadata> {
  const generator = generatorAt((await params).kind);
  if (!generator) return {};
  // Every result's address counts as the same page for a search engine.
  const address = `/generators/${generator.slug}`;
  return {
    title: `${generator.metaTitle} · Loreum`,
    description: generator.metaDescription,
    alternates: { canonical: address },
    openGraph: {
      title: generator.metaTitle,
      description: generator.metaDescription,
      url: address,
    },
  };
}

export default async function GeneratorPage({
  params,
  searchParams,
}: GeneratorPageProps) {
  const address = await searchParams;
  const version = versionFrom(address[VERSION_PARAM]);
  const generator = generatorAt((await params).kind, version);
  if (!generator) notFound();
  const choices = choicesFrom(generator, version, address);
  const add = address[ADD_PARAM];

  return (
    <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16">
      <PageHeader
        eyebrow="Generators"
        title={generator.title}
        lede={generator.lede}
      />
      <div className="mt-10">
        <GeneratorTool
          key={toQuery(generator, choices)}
          slug={generator.slug}
          initial={choices}
          initialAdd={typeof add === "string" ? add : null}
        />
      </div>

      <section className="mt-20">
        <h2 className="text-2xl tracking-[-0.03em]">Ways to use a result</h2>
        <div className="mt-6 grid gap-8 md:grid-cols-3">
          {generator.uses.map((use) => (
            <div key={use.title}>
              <h3 className="text-base font-medium">{use.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                {use.text}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-20">
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-2xl tracking-[-0.03em]">More generators</h2>
          <Link
            href="/generators"
            className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            All generators
          </Link>
        </div>
        <GeneratorCards except={generator.slug} />
      </section>
    </div>
  );
}
