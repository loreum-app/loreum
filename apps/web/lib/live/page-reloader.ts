import { ApiError, onWorldWrite } from "@/lib/api";

export interface ReloadedPage<T> {
  /** What the page shows, or null until it has loaded. */
  shown: T | null;
  /** The record on the page: what was read of another one isn't shown. */
  id?: string;
  /** Reads it again from the API. */
  load: () => Promise<T>;
  /** Shows what was read. Not called when nothing is different. */
  show: (next: T) => void;
  /** Whether it shows texts that are written together, or their word counts. */
  showsTexts: boolean;
  /** While true, such as during a drag, the page isn't replaced. */
  hold: boolean;
}

export const RELOAD_TIMES = {
  /** Between the tries of a reload that fails. */
  retryMs: 5_000,
  /** Then the page waits for the next change or connection. */
  retries: 3,
};

/**
 * Loads an open page again when it may be out of date: one read at a time,
 * and none while the tab is in the background or the page asks to be left
 * alone. What was due then is read afterwards.
 */
export class PageReloader<T> {
  private due = false;
  private running: Promise<void> | null = null;
  private failures = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;

  constructor(
    /** The page as it is now. */
    private readonly page: () => ReloadedPage<T>,
    /** Whether the page's record is gone, or hidden from the person. */
    private readonly setGone: (gone: boolean) => void,
  ) {}

  start(): void {
    this.stopped = false;
    document.addEventListener("visibilitychange", this.resume);
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    document.removeEventListener("visibilitychange", this.resume);
  }

  /** Resolves once the page shows what is stored now, if it can be read. */
  changed(): Promise<void> {
    this.due = true;
    this.failures = 0;
    return this.resume();
  }

  /**
   * The same when only texts of other records changed, by their ids: a page
   * that shows none of them isn't read again. While a read is due or running,
   * what the page will show isn't known yet.
   */
  textsChanged(ids: readonly string[]): Promise<void> {
    const { shown, showsTexts } = this.page();
    if (!this.due && !this.running) {
      if (!showsTexts) return Promise.resolve();
      const loaded = JSON.stringify(shown);
      if (shown !== null && !ids.some((id) => loaded.includes(`"${id}"`)))
        return Promise.resolve();
    }
    return this.changed();
  }

  /** Reads what is due, if anything is. */
  resume = (): Promise<void> => {
    this.running ??= this.readWhileDue().finally(() => {
      this.running = null;
    });
    return this.running;
  };

  private async readWhileDue(): Promise<void> {
    while (
      this.due &&
      !this.stopped &&
      !document.hidden &&
      !this.page().hold &&
      (await this.read())
    );
  }

  /** Whether the API answered. */
  private async read(): Promise<boolean> {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.due = false;
    const { id, load } = this.page();
    let writes = 0;
    const stopCounting = onWorldWrite(() => {
      writes += 1;
    });
    try {
      const next = await load();
      if (this.stopped || this.page().id !== id) return true;
      this.failures = 0;
      this.setGone(false);
      const { shown, show, hold } = this.page();
      // An answer from before this tab's own save has the old values.
      if (writes > 0 || hold) this.due = true;
      else if (JSON.stringify(next) !== JSON.stringify(shown)) show(next);
      return true;
    } catch (error) {
      if (this.stopped || this.page().id !== id) return true;
      if (error instanceof ApiError && error.status === 404) {
        this.setGone(true);
        return true;
      }
      this.due = true;
      this.failures += 1;
      if (this.failures <= RELOAD_TIMES.retries)
        this.retryTimer = setTimeout(
          () => void this.resume(),
          RELOAD_TIMES.retryMs,
        );
      return false;
    } finally {
      stopCounting();
    }
  }
}
