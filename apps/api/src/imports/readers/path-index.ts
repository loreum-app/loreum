import { nameKey } from "./names";

/**
 * Files by the ends of their paths, which links use: "Docks/Tern" means
 * "Places/Docks/Tern". A link finds its files at once, however many others
 * have the same name in other folders.
 */
export class PathIndex<T, F> {
  private readonly byEnd = new Map<string, T[]>();
  private readonly prepared = new Map<string, F>();

  /**
   * `prepare` makes what links look at from the files with one end. It is
   * called once for each end that a link asks for.
   */
  constructor(
    files: Iterable<T>,
    pathOf: (file: T) => string,
    private readonly prepare: (files: readonly T[]) => F,
  ) {
    for (const file of files) {
      const path = nameKey(pathOf(file));
      for (let at = 0; ; at += 1) {
        const end = path.slice(at);
        const known = this.byEnd.get(end);
        if (known) known.push(file);
        else this.byEnd.set(end, [file]);
        at = path.indexOf("/", at);
        if (at === -1) break;
      }
    }
  }

  /** What was prepared for the files whose path ends with these folders and name. */
  get(path: string): F | undefined {
    const end = nameKey(path);
    const files = this.byEnd.get(end);
    if (!files) return undefined;
    let prepared = this.prepared.get(end);
    if (prepared === undefined) {
      prepared = this.prepare(files);
      this.prepared.set(end, prepared);
    }
    return prepared;
  }
}
