/**
 * Removes metadata, such as where a photo was taken, from images uploaded
 * before the API removed it at upload. Run once after deploying the
 * image_metadata_removed migration, once the previous release has drained;
 * safe to run again, and safe while the API is serving.
 *
 *   pnpm --filter api images:remove-metadata
 */
import "dotenv/config";
import { ConfigService } from "@nestjs/config";
import { createPgAdapter } from "../src/prisma/pg-adapter";
import { PrismaClient } from "../generated/prisma/client";
import { AppConfig } from "../src/config/app.config";
import { EdgeCachePurger } from "../src/images/edge-cache-purger";
import { R2ImageStorage, r2SettingsFromEnv } from "../src/images/image-storage";
import { removeStoredImageMetadata } from "../src/images/metadata-cleanup";

async function main() {
  const storage = new R2ImageStorage(r2SettingsFromEnv(process.env));
  const purger = new EdgeCachePurger(
    new AppConfig(new ConfigService(process.env)),
  );
  const prisma = new PrismaClient({
    adapter: createPgAdapter({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const started = Date.now();
    const { cleaned, alreadyClean, failed } = await removeStoredImageMetadata(
      prisma,
      storage,
      (imageIds) => purger.purge(imageIds),
      (imageId, reason) => console.error(`Image ${imageId} failed: ${reason}`),
    );
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(
      `Removed the metadata of ${cleaned} images in ${seconds}s; ${alreadyClean} had none.`,
    );
    if (failed.length) {
      console.error(`${failed.length} images failed; run again to retry them.`);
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
