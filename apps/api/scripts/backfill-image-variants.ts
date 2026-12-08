/**
 * Generates the resized variants (160, 640, and 1600 pixels wide) of images
 * uploaded before the API generated them at upload. Run once after deploying
 * the image_variants migration; safe to run again, and safe while the API
 * is serving. Until an image is processed it is served at its original size.
 *
 *   pnpm --filter api images:backfill-variants
 */
import "dotenv/config";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { PrismaClient } from "../generated/prisma/client";
import { R2ImageStorage, r2SettingsFromEnv } from "../src/images/image-storage";
import { backfillImageVariants } from "../src/images/variant-backfill";

async function main() {
  const storage = new R2ImageStorage(r2SettingsFromEnv(process.env));
  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const { generated, failed } = await backfillImageVariants(
      prisma,
      storage,
      (imageId, reason) => console.error(`Image ${imageId} failed: ${reason}`),
    );
    console.log(`Generated variants for ${generated} images.`);
    if (failed.length) {
      console.error(
        `${failed.length} images failed and keep being served at their original size; run again to retry them.`,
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
