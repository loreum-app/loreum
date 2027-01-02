import {
  Test,
  type TestingModule,
  type TestingModuleBuilder,
} from "@nestjs/testing";
import {
  INestApplication,
  RequestMethod,
  ValidationPipe,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import cookieParser from "cookie-parser";
import { AppModule } from "../app.module";
import { PrismaService } from "../prisma/prisma.service";
import { CookieService } from "../auth/services/cookie.service";
import { AppConfig } from "../config/app.config";
import { corsOptionsDelegate } from "../common/cors";
import { MCP_PATH, mcpJsonBody } from "../mcp/mcp-body-parser";
import { McpCredentials } from "../mcp/mcp-auth.guard";
import { StripePrices } from "../billing/stripe-prices";
import {
  STRIPE_WEBHOOK_PATH,
  stripeWebhookBody,
} from "../billing/stripe-webhook-body";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { TextLimitPipe } from "../common/text-limits";
import { useJsonBodies } from "../common/json-body";
import { installClientIp } from "../common/client-ip";
import { PrismaExceptionFilter } from "../common/filters/prisma-exception.filter";
import { ErrorReportingFilter } from "../common/filters/error-reporting.filter";
import { HttpAdapterHost } from "@nestjs/core";
import { shouldRerunTransaction } from "../common/database-conflicts";
import { assertTestDatabase } from "./db-guard";
import { checkHistoryCoverage, noteRequest } from "./history-coverage";
import { IMAGE_STORAGE, ImageStorage } from "../images/image-storage";
import { InMemoryImageStorage } from "./in-memory-image-storage";
import { MaintenanceListener } from "../queue/listeners/maintenance.listener";

/**
 * Boots a full NestJS app for integration tests.
 * Uses the real AppModule with a test database. Image storage is held in
 * memory unless a test passes its own (the R2 integration test does), and
 * `override` replaces other providers.
 */
export async function createTestApp(options?: {
  imageStorage?: ImageStorage;
  override?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
}): Promise<{
  app: INestApplication;
  prisma: PrismaService;
  module: TestingModule;
  imageStorage: ImageStorage;
}> {
  assertTestDatabase();

  const imageStorage = options?.imageStorage ?? new InMemoryImageStorage();
  const builder = Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(IMAGE_STORAGE)
    .useValue(imageStorage)
    // Registers the jobs that run by the clock. In a test they would change
    // its records, or ask Stripe, whenever the hour came round.
    .overrideProvider(MaintenanceListener)
    .useValue({});
  const module = await (options?.override?.(builder) ?? builder).compile();

  const app = module.createNestApplication<NestExpressApplication>();
  app.use(noteRequest);
  installClientIp(app, app.get(AppConfig).trustedProxies);

  app.setGlobalPrefix("v1", {
    exclude: [{ path: ".well-known/*path", method: RequestMethod.GET }],
  });
  app.use(cookieParser());
  // Authenticated MCP requests can carry base64 images; see mcp-body-parser.ts.
  app.use(MCP_PATH, mcpJsonBody(app.get(McpCredentials)));
  app.use(STRIPE_WEBHOOK_PATH, stripeWebhookBody());
  useJsonBodies(app);
  app.enableCors(corsOptionsDelegate(app.get(AppConfig)));
  app.useGlobalFilters(
    new ErrorReportingFilter(app.get(HttpAdapterHost).httpAdapter),
    new PrismaExceptionFilter(),
  );
  app.useGlobalPipes(
    new TextLimitPipe(),
    new ValidationPipe({
      transform: true,
      whitelist: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Listen once for the app's lifetime. Given a server that is not listening,
  // supertest starts it for each request and closes it when that request's
  // response arrives, and the close drops other requests still connecting, so
  // concurrent requests fail with ECONNRESET.
  await app.listen(0, "127.0.0.1");

  const prisma = module.get(PrismaService);

  return { app, prisma, module, imageStorage };
}

/**
 * For createTestApp's `override`, in a test that boots with billing on: the
 * app then starts billing without comparing its prices with Stripe.
 */
export function withoutStripePrices(
  builder: TestingModuleBuilder,
): TestingModuleBuilder {
  return builder.overrideProvider(StripePrices).useValue({
    assertReadyToStart: async () => {},
    alertIfWrong: async () => {},
  });
}

/**
 * Creates a test user in the database and returns a valid JWT + auth header.
 */
export async function createAuthenticatedUser(
  prisma: PrismaService,
  module: TestingModule,
  overrides?: { email?: string; name?: string; emailVerified?: boolean },
) {
  const jwtService = module.get(JwtService);

  const email = overrides?.email ?? "test@example.com";
  const name = overrides?.name ?? "Test User";

  // Create user with required extension tables
  const user = await prisma.user.create({
    data: {
      email,
      emailVerified: overrides?.emailVerified ?? true,
      name,
      username:
        email.split("@")[0] + "-" + Math.random().toString(36).slice(2, 6),
      profile: { create: {} },
      preferences: { create: {} },
    },
  });

  // Create a valid session
  const session = await prisma.session.create({
    data: {
      userId: user.id,
      tokenFamily: crypto.randomUUID(),
      expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000), // 60 days
    },
  });

  const token = jwtService.sign({
    sub: user.id,
    email: user.email,
    roles: user.roles,
    sessionId: session.id,
    tokenFamily: session.tokenFamily,
  });

  const cookieService = module.get(CookieService);
  const csrfToken = cookieService.generateCsrfToken(session.id);

  return {
    user,
    session,
    token,
    cookie: `auth_token=${token}; csrf_token=${csrfToken}`,
    csrfToken,
  };
}

/**
 * Gives a test user a subscription so plan limits reflect that plan.
 */
export async function giveSubscription(
  prisma: PrismaService,
  userId: string,
  plan: "FREE" | "PRO" | "TEAM" = "PRO",
) {
  return prisma.subscription.create({
    data: { userId, plan, status: "ACTIVE" },
  });
}

/**
 * Empties every table so each test starts from a known state.
 *
 * Refuses to run unless DATABASE_URL names a test database: pointed at a
 * development database this would delete real work.
 *
 * Every table goes into one TRUNCATE statement. Truncating them one at a time
 * with CASCADE re-truncates each table's whole foreign-key closure on every
 * statement, which made each call about eight times slower and pushed the
 * hook past its timeout when the machine was under load.
 *
 * The app under test can still be working on what the previous test started,
 * such as reading an open page again. When Postgres sees a deadlock between
 * the two and cancels the TRUNCATE, nothing was emptied, so it runs again.
 */
export async function cleanDatabase(prisma: PrismaService) {
  assertTestDatabase();
  await checkHistoryCoverage();
  for (let left = 4; ; left--) {
    try {
      return await truncateTables(prisma);
    } catch (err) {
      if (left === 0 || !shouldRerunTransaction(err)) throw err;
    }
  }
}

async function truncateTables(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(`
    DO $$ DECLARE tables text;
    BEGIN
      SELECT string_agg(format('%I.%I', schemaname, tablename), ', ')
        INTO tables
        FROM pg_tables
        WHERE schemaname = 'public' AND tablename != '_prisma_migrations';
      EXECUTE 'TRUNCATE TABLE ' || tables;
    END $$;
  `);
}

/**
 * Puts an uploaded image in the gallery of a new, non-secret entity, so
 * readers who see that entity may open the image (see imageVisibleTo).
 * Returns the entity's id.
 */
export async function showImageInGallery(
  prisma: PrismaService,
  projectId: string,
  imageId: string,
  entity: { name?: string; secret?: boolean } = {},
): Promise<string> {
  const name = entity.name ?? `Pictured ${imageId.slice(-6)}`;
  const created = await prisma.entity.create({
    data: {
      projectId,
      type: "CHARACTER",
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      secret: entity.secret ?? false,
    },
  });
  await prisma.entityImage.create({
    data: { projectId, entityId: created.id, imageId, position: 0 },
  });
  return created.id;
}
