import { slugify } from "../../common/utils/slug";

const MAX_NAME_BYTES = 120;
// Names Windows gives to devices, with or without an extension.
const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/;

/**
 * A name as one safe part of a path: letters, digits, and hyphens only, so
 * it can't leave its folder, start a spreadsheet formula, hide its
 * direction, or be a device name, and short enough for every file system.
 */
export function safeFileName(name: string): string {
  let safe = "";
  let bytes = 0;
  for (const character of slugify(name)) {
    bytes += Buffer.byteLength(character);
    if (bytes > MAX_NAME_BYTES) break;
    safe += character;
  }
  safe = safe.replace(/-+$/, "");
  return DEVICE_NAME.test(safe) ? `${safe}-file` : safe;
}

/** Gives each file of an archive a path no other has, ignoring case. */
export class FileNames {
  private readonly taken = new Set<string>();

  /** `folder` is a path made of safe parts, or "" for the top. */
  path(folder: string, name: string, extension: string): string {
    const base = `${folder ? `${folder}/` : ""}${safeFileName(name)}`;
    for (let count = 1; ; count += 1) {
      const path = `${base}${count === 1 ? "" : `-${count}`}.${extension}`;
      const key = path.toLowerCase();
      if (this.taken.has(key)) continue;
      this.taken.add(key);
      return path;
    }
  }
}

/** A Content-Disposition value that saves the response under this name. */
export function attachment(
  name: string,
  suffix: string | null,
  extension: string,
): string {
  const file = `${safeFileName(name)}${suffix ? `-${suffix}` : ""}.${extension}`;
  const ascii = file.replace(/[^\x20-\x7e]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file)}`;
}
