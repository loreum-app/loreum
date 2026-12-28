import type { Metadata } from "next";
import { GeneratorCards } from "@/components/generators/generator-cards";
import { CreateWorldLink } from "@/components/landing/create-world-link";
import { PageHeader } from "@/components/page-header";

const title = "Free Generators for RPGs, Novels, and Tabletop Games";
const description =
  "Generate names, characters, places, organizations, items, creatures, and quests for a computer RPG, a novel, or a tabletop game. No account needed.";

export const metadata: Metadata = {
  title: `${title} · Loreum`,
  description,
  alternates: { canonical: "/generators" },
  openGraph: { title, description, url: "/generators" },
};

export default function GeneratorsPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
      <PageHeader
        eyebrow="Generators"
        title="Ideas for your next world"
        lede="Every line of a result can be replaced on its own, so you can keep the parts you like. No account is needed."
      />
      <section className="mt-16">
        <h2 className="sr-only">All generators</h2>
        <GeneratorCards />
      </section>
      <section className="mt-20 max-w-2xl">
        <h2 className="text-2xl tracking-[-0.03em]">Keep what you generate</h2>
        <p className="mt-3 leading-relaxed text-muted-foreground">
          With a Loreum account you can add a result to one of your worlds as a
          character, a location, a quest, or another record. You review and edit
          it first.
        </p>
        <div className="mt-6">
          <CreateWorldLink>Create a world</CreateWorldLink>
        </div>
      </section>
    </div>
  );
}
