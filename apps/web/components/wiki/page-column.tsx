/**
 * The centered column for a wiki page outside the article grid, such as the
 * relationship list and the relationships page's error and not-found states.
 */
export function WikiPageColumn({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
      {children}
    </div>
  );
}
