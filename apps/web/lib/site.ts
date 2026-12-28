/** The site's own address, without a slash at the end. */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://loreum.app"
).replace(/\/+$/, "");
