/**
 * Pages that use the whole area below the header, such as canvases and
 * editors. There is no container here, because these pages set their height
 * by the area itself.
 */
export default function FullLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
