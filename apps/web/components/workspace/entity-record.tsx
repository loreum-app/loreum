import { SignalPanel } from "@/components/signal-panel";

/**
 * Page frame for an entity record: the header, then the main column of
 * sections beside a rail of the image gallery and the facts. The rail scrolls
 * with the page: a sticky rail taller than the window could only be scrolled
 * to its end by scrolling the whole page to the bottom. On small
 * screens the rail comes first, so the facts read before the prose.
 */
export function EntityRecord({
  header,
  gallery,
  railLabel,
  rail,
  children,
}: {
  header: React.ReactNode;
  /** An image gallery shown at the top of the rail, for records that have one. */
  gallery?: React.ReactNode;
  /** Mono label on the rail panel, e.g. "Dossier". */
  railLabel: string;
  rail: React.ReactNode;
  /** The main column's sections, in reading order. */
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      {header}
      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <aside className="lg:col-start-2 lg:row-start-1">
          <div className="space-y-6">
            {gallery}
            <SignalPanel label={railLabel}>{rail}</SignalPanel>
          </div>
        </aside>
        <div className="min-w-0 space-y-10 lg:col-start-1 lg:row-start-1">
          {children}
        </div>
      </div>
    </div>
  );
}
