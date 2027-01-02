// Must stay the first import; see instrument.ts.
import "./instrument";
import { HttpAdapterHost, NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Logger, RequestMethod, ValidationPipe } from "@nestjs/common";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { AppConfig } from "./config/app.config";
import { PrismaExceptionFilter } from "./common/filters/prisma-exception.filter";
import { ErrorReportingFilter } from "./common/filters/error-reporting.filter";
import { corsOptionsDelegate } from "./common/cors";
import { MCP_PATH, mcpJsonBody } from "./mcp/mcp-body-parser";
import { McpCredentials } from "./mcp/mcp-auth.guard";
import {
  STRIPE_WEBHOOK_PATH,
  stripeWebhookBody,
} from "./billing/stripe-webhook-body";
import { TextLimitPipe } from "./common/text-limits";
import { useJsonBodies } from "./common/json-body";
import { checkCloudflareRanges, installClientIp } from "./common/client-ip";
import { shutDownOnSignals } from "./shutdown";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(AppConfig);

  // Behind a reverse proxy every client would otherwise share the proxy's IP
  // and therefore one rate-limit bucket. See docs/DEPLOYMENT.md.
  installClientIp(app, config.trustedProxies);
  // Read now, so a missing or inconsistent setting stops startup instead of
  // failing on first use.
  void config.api;
  void config.jwt;
  void config.exportCursorSecret;
  void config.mail;
  void config.stripe;
  if (config.trustedProxies.includes("cloudflare")) {
    const logger = new Logger("ClientIp");
    void checkCloudflareRanges((message) => logger.warn(message));
  }

  // Global prefix. OAuth discovery documents must live at the origin root
  // (RFC 8414 / RFC 9728), so they are excluded.
  app.setGlobalPrefix("v1", {
    exclude: [{ path: ".well-known/*path", method: RequestMethod.GET }],
  });

  // Cookie parser
  app.use(cookieParser());
  // Authenticated MCP requests can carry base64 images; see mcp-body-parser.ts.
  app.use(MCP_PATH, mcpJsonBody(app.get(McpCredentials)));
  app.use(STRIPE_WEBHOOK_PATH, stripeWebhookBody());
  useJsonBodies(app);

  // Security headers
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Fallback for any resource type not explicitly listed — restrict to same origin
          defaultSrc: ["'self'"],

          // Only execute JS from your own domain — blocks injected scripts from attacker-controlled servers
          scriptSrc: ["'self'"],

          // Allow inline styles (CSS-in-JS libraries like styled-components/emotion need this unfortunately)
          styleSrc: ["'self'", "'unsafe-inline'"],

          // Allow images from same origin, data URIs (base64 inline images), and any HTTPS source
          imgSrc: ["'self'", "data:", "https:"],

          // Restrict where JS can make network requests — add each third-party API you call from the browser
          connectSrc: ["'self'", "https://api.stripe.com"],

          // Block all iframe embedding — no legitimate reason for iframes in most apps
          frameSrc: ["'none'"],

          // Block Flash, Java applets, and other plugin-based content — legacy attack vector, just kill it
          objectSrc: ["'none'"],

          // Prevent attackers from injecting a <base> tag to redirect all relative URLs to their domain
          baseUri: ["'self'"],

          // Restrict where forms can submit to — prevents form action hijacking via injected HTML
          formAction: ["'self'"],

          // Tell browsers to auto-upgrade any http:// references to https://
          upgradeInsecureRequests: [],
        },
      },

      // Force HTTPS for 1 year, including subdomains — browser won't even attempt HTTP after first visit
      hsts: { maxAge: 31536000, includeSubDomains: true },

      // Prevent your site from being embedded in iframes on other domains — blocks clickjacking attacks
      frameguard: { action: "deny" },

      // Prevent browsers from guessing Content-Type — stops attackers from tricking the browser into
      // executing a JSON or text response as HTML/JS
      noSniff: true,

      // Send the full origin on same-origin requests, only the origin (no path) on cross-origin —
      // prevents leaking internal URL paths to third parties
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    }),
  );

  // CORS. The web app gets a credentialed, single-origin policy. MCP and OAuth
  // endpoints are bearer/PKCE based (no cookies) and must be reachable from
  // browser-hosted MCP clients, so they are open to any origin.
  app.enableCors(corsOptionsDelegate(config));

  // Exception filters. The catch-all comes first so that the Prisma filter,
  // which matches only Prisma errors, is tried before it.
  app.useGlobalFilters(
    new ErrorReportingFilter(app.get(HttpAdapterHost).httpAdapter),
    new PrismaExceptionFilter(),
  );

  // Validation
  app.useGlobalPipes(
    new TextLimitPipe(),
    new ValidationPipe({
      transform: true,
      whitelist: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Swagger (requires ENABLE_SWAGGER=true, never in production)
  if (config.enableSwagger) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Loreum API")
      .setDescription("Worldbuilding and story planning platform API")
      .setVersion("0.2.0")
      .addCookieAuth("auth_token")
      .addBearerAuth()
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("docs", app, document);
  }

  await app.listen(config.api.port, config.api.host);
  shutDownOnSignals(app, new Logger("Shutdown"));
  console.log(
    `Loreum API running on http://${config.api.host}:${config.api.port}`,
  );
  console.log(`MCP endpoint: ${config.mcp.resourceUrlTemplate}`);
  console.log(`OAuth issuer: ${config.mcp.issuer}`);
  if (config.enableSwagger) {
    console.log(`Swagger docs: http://localhost:${config.api.port}/docs`);
  }
}
bootstrap();
