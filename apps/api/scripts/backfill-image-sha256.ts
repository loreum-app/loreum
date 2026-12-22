/**
 * Stores the SHA-256 fingerprint of image files (originals and resized
 * variants) stored before the API recorded one with each file. Run once
 * after deploying the image_sha256 migration, once the previous release has
 * drained; safe to run again, and safe while the API is serving. Until a
 * file is processed, exports list its sha256 as null.
 *
 *   pnpm --filter api images:backfill-sha256
 */
import "dotenv/config";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { PrismaClient } from "../generated/prisma/client";
import { R2ImageStorage, r2SettingsFromEnv } from "../src/images/image-storage";
import { backfillImageSha256 } from "../src/images/sha256-backfill";

async function main() {
  const storage = new R2ImageStorage(r2SettingsFromEnv(process.env));
  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const started = Date.now();
    const { fingerprinted, failed } = await backfillImageSha256(
      prisma,
      storage,
      (storageKey, reason) =>
        console.error(`File ${storageKey} failed: ${reason}`),
    );
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(
      `Stored the fingerprint of ${fingerprinted} files in ${seconds}s.`,
    );
    if (failed.length) {
      console.error(
        `${failed.length} files failed and keep a null fingerprint; run again to retry them.`,
      );
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
