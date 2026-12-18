import { redirect } from "next/navigation";

/**
 * Each type's designer is at /fields/<type>; the breadcrumb's "Fields and
 * sheets" link leads to the world's types.
 */
export default async function FieldsIndexPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  redirect(`/projects/${encodeURIComponent(slug)}/entities`);
}
