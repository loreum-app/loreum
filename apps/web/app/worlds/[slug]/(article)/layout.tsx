import { WikiArticleGrid } from "@/components/wiki/wiki-shell";

/**
 * Every wiki page except the relationship map, which fills the page below
 * the wiki header. The route group leaves the URLs unchanged.
 */
export default function WikiArticleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <WikiArticleGrid>{children}</WikiArticleGrid>;
}
