/** Settings to read and fill in, in lines that stay short enough to read. */
export default function SettingsFormsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <div className="max-w-3xl">{children}</div>;
}
