import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { isIP } from "net";
import { isProxyTrustEntry } from "../common/client-ip";
import { R2Settings, r2SettingsFromEnv } from "../images/image-storage";

export interface OAuthClientSettings {
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
}

/** Prices of one Team seat; quantity is the number of seats. */
export interface TeamPrices {
  monthlyPrice: string;
  yearlyPrice: string;
}

/** Stripe credentials and the prices Loreum sells (see AppConfig.stripe). */
export interface StripeSettings {
  secretKey: string;
  /**
   * The key browsers load the payment form with, of the same mode as the
   * secret key. Null sends everyone who buys a plan to Stripe's own page.
   */
  publishableKey: string | null;
  webhookSecret: string;
  proMonthlyPrice: string;
  proYearlyPrice: string;
  /**
   * Prices of one storage add-on block on a monthly and on a yearly plan;
   * quantity is the block count. A subscription's items share one billing
   * interval, so each plan interval has its own add-on price.
   */
  storageAddonMonthlyPrice: string;
  storageAddonYearlyPrice: string;
  /** Null while this server doesn't sell the Team plan. */
  team: TeamPrices | null;
  /** Whether the key is a live-mode key; webhook events must match it. */
  livemode: boolean;
  /** The customer portal's settings in Stripe; null for the account's default. */
  portalConfiguration: string | null;
}

@Injectable()
export class AppConfig {
  constructor(private configService: ConfigService) {}

  get isDevelopment(): boolean {
    return this.configService.get("NODE_ENV") !== "production";
  }

  get isProduction(): boolean {
    return this.configService.get("NODE_ENV") === "production";
  }

  get enableSwagger(): boolean {
    return (
      this.configService.get("ENABLE_SWAGGER") === "true" && this.isDevelopment
    );
  }

  get api() {
    const host = this.configService.get<string>("API_HOST") || "127.0.0.1";
    if (!isIP(host)) {
      throw new Error(`API_HOST must be an IP address, got "${host}".`);
    }
    return {
      /**
       * The address the API listens on. Only this machine reaches the
       * default, which is where the proxy in front of it runs.
       */
      host,
      port: parseInt(this.configService.get("API_PORT") ?? "3021", 10),
      corsOrigin:
        this.configService.get("CORS_ORIGIN") ?? "http://localhost:3020",
    };
  }

  /**
   * Public origin of this API as MCP clients reach it (no trailing slash),
   * e.g. https://api.loreum.app. Used as the OAuth issuer and as the base for
   * every advertised MCP resource URL, so it must match what users paste into
   * their MCP client exactly.
   */
  get publicUrl(): string {
    const raw =
      this.configService.get("PUBLIC_API_URL") ??
      `http://localhost:${this.api.port}`;
    // Tolerate the web app's spelling (…/v1): the API adds the prefix itself.
    return raw.replace(/\/+$/, "").replace(/\/v1$/, "");
  }

  /**
   * Public URL of an uploaded image under the current configuration. Built
   * when a response is written and never stored, so a change of
   * PUBLIC_API_URL applies everywhere without touching data.
   */
  imageUrl(imageId: string): string {
    return `${this.publicUrl}/v1/images/${imageId}`;
  }

  /**
   * Cloudflare zone and API token for purging cached image responses; null
   * when either is unset, and purges are then skipped.
   */
  get cloudflarePurge(): { zoneId: string; apiToken: string } | null {
    const zoneId = this.configService.get<string>("CLOUDFLARE_ZONE_ID")?.trim();
    const apiToken = this.configService
      .get<string>("CLOUDFLARE_API_TOKEN")
      ?.trim();
    return zoneId && apiToken ? { zoneId, apiToken } : null;
  }

  /** Cloudflare R2 settings; throws naming any missing variable. */
  get r2(): R2Settings {
    return r2SettingsFromEnv(
      Object.fromEntries(
        [
          "R2_ENDPOINT",
          "R2_ACCESS_KEY_ID",
          "R2_SECRET_ACCESS_KEY",
          "R2_BUCKET",
          "R2_KEY_PREFIX",
        ].map((name) => [name, this.configService.get<string>(name)]),
      ),
    );
  }

  /** Public origin of the web app (consent screen, sign-in). */
  get webUrl(): string {
    const raw = this.configService.get("WEB_URL") ?? this.api.corsOrigin;
    return raw.replace(/\/+$/, "");
  }

  /**
   * Where the API asks the web app to drop a world's cached wiki pages, or
   * null when WIKI_REVALIDATE_SECRET is not set (see WikiRevalidationService).
   */
  get wikiRevalidation(): { url: string; secret: string } | null {
    const secret = this.configService.get<string>("WIKI_REVALIDATE_SECRET");
    if (!secret) return null;
    return { url: `${this.webUrl}/api/wiki-revalidate`, secret };
  }

  get mcp() {
    const base = this.publicUrl;
    return {
      /** OAuth issuer identifier (RFC 8414). */
      issuer: base,
      /**
       * Canonical per-project MCP resource URL (RFC 8707 audience). The slug
       * is percent-encoded, which is how clients write a URL whose path has
       * non-ASCII characters, so string comparisons of the URL match.
       */
      resourceUrl: (projectSlug: string) =>
        `${base}/v1/mcp/${encodeURIComponent(projectSlug)}`,
      /** The resource URL with a placeholder, for messages. */
      resourceUrlTemplate: `${base}/v1/mcp/<project-slug>`,
      /** RFC 9728 protected resource metadata URL for a project. */
      resourceMetadataUrl: (projectSlug: string) =>
        `${base}/.well-known/oauth-protected-resource/v1/mcp/${encodeURIComponent(projectSlug)}`,
      /** Legacy project-less endpoint (API keys only). */
      legacyEndpoint: `${base}/v1/mcp`,
      docsUrl: `${this.webUrl}/docs/mcp`,
    };
  }

  get oauth() {
    const extras = (this.configService.get("OAUTH_ALLOWED_REDIRECT_URIS") ?? "")
      .split(",")
      .map((s: string) => s.trim())
      .filter(Boolean);
    return {
      authorizationCodeTtlSeconds: 10 * 60,
      accessTokenTtlSeconds: parseInt(
        this.configService.get("OAUTH_ACCESS_TOKEN_TTL_SECONDS") ?? "3600",
        10,
      ),
      refreshTokenTtlSeconds: parseInt(
        this.configService.get("OAUTH_REFRESH_TOKEN_TTL_SECONDS") ??
          String(90 * 24 * 60 * 60),
        10,
      ),
      /** Dynamically registered client secrets expire after this (0 = never). */
      clientSecretTtlSeconds: 0,
      /**
       * Tests only: let Client ID Metadata Documents be fetched over http from
       * loopback addresses. Never enable in production.
       */
      cimdAllowInsecure:
        this.configService.get("OAUTH_CIMD_ALLOW_INSECURE") === "true",
      /**
       * Redirect URIs accepted for any client even if not in its registration
       * (operator-controlled escape hatch, comma separated).
       */
      extraAllowedRedirectUris: extras as string[],
    };
  }

  /**
   * Billing is dormant: every account has every feature until this flips on.
   * Kept as a switch so plan gating can be enabled without code changes.
   */
  get billing() {
    return {
      enabled: this.configService.get("BILLING_ENABLED") === "true",
    };
  }

  /**
   * World members: invites, roles, and character assignments. Off, the
   * members routes answer 404 and a world's owner is its only role. Turned on
   * only after the previous deploy color is drained (see docs/DEPLOYMENT.md).
   */
  get collaboration() {
    return {
      enabled: this.configService.get("COLLABORATION_ENABLED") === "true",
    };
  }

  /**
   * Quests and conversations: off, their routes answer 404 and their MCP
   * tools aren't registered. An older release can't undo or export them, so
   * this is turned on only after the previous deploy color is drained (see
   * docs/DEPLOYMENT.md).
   */
  get quests() {
    return { enabled: this.configService.get("QUESTS_ENABLED") === "true" };
  }

  /**
   * Writing together: the socket at /v1/collab and its tickets. Off, there is
   * no route, no upgrade handling, and no Redis subscription. Turned on only
   * after the previous deploy color is drained (see docs/DEPLOYMENT.md).
   */
  get coEditing() {
    return { enabled: this.configService.get("CO_EDITING_ENABLED") === "true" };
  }

  /**
   * Restoring a world to an earlier moment. Off, its routes answer 404. An
   * older release changes a world without waiting for a restore, so this is
   * turned on only after the previous deploy color is drained, and off before
   * a rollback (see docs/DEPLOYMENT.md). `worker` says which process runs the
   * jobs: the API, or one of their own (restore-worker.ts).
   */
  get worldRestore(): {
    enabled: boolean;
    worker: "in-process" | "separate";
  } {
    const worker =
      this.configService.get<string>("WORLD_RESTORE_WORKER") || "in-process";
    if (worker !== "in-process" && worker !== "separate") {
      throw new Error(
        `WORLD_RESTORE_WORKER must be "in-process" or "separate", and is "${worker}"`,
      );
    }
    return {
      enabled: this.configService.get("WORLD_RESTORE_ENABLED") === "true",
      worker,
    };
  }

  /**
   * Creating secret sections. Off, a new one is refused; sections that exist
   * are still read, hidden, and edited. An older release can't undo or export
   * them, so this is turned on only after the previous deploy color is
   * drained (see docs/DEPLOYMENT.md).
   */
  get secretSections() {
    return {
      enabled: this.configService.get("SECRET_SECTIONS_ENABLED") === "true",
    };
  }

  /**
   * Making a map's layer secret. Off, it is refused; layers that are secret
   * stay hidden and can still be edited. An older release shows players what
   * is on a secret layer, so this is turned on only after the previous deploy
   * color is drained (see docs/DEPLOYMENT.md).
   */
  get mapLayers() {
    return {
      enabled: this.configService.get("MAP_LAYERS_ENABLED") === "true",
    };
  }

  /**
   * The Team plan's prices, or null when neither is set: Team is then not on
   * sale, and Pro still is. Setting only one of them is a mistake.
   */
  get teamPrices(): TeamPrices | null {
    const names = {
      monthlyPrice: "STRIPE_PRICE_TEAM_MONTHLY",
      yearlyPrice: "STRIPE_PRICE_TEAM_YEARLY",
    };
    const read = (name: string) =>
      this.configService.get<string>(name)?.trim() || null;
    const monthlyPrice = read(names.monthlyPrice);
    const yearlyPrice = read(names.yearlyPrice);
    if (monthlyPrice === null && yearlyPrice === null) return null;
    if (monthlyPrice === null || yearlyPrice === null) {
      throw new Error(
        `The Team prices must be set together; missing ${monthlyPrice === null ? names.monthlyPrice : names.yearlyPrice}.`,
      );
    }
    for (const [name, price] of [
      [names.monthlyPrice, monthlyPrice],
      [names.yearlyPrice, yearlyPrice],
    ]) {
      if (!price!.startsWith("price_")) {
        throw new Error(`${name} must start with price_.`);
      }
    }
    return { monthlyPrice, yearlyPrice };
  }

  /**
   * Stripe settings (see BillingService), or null when none is set. Apart
   * from the optional Team prices (see teamPrices), publishable key, and
   * portal configuration, they are all or nothing,
   * and BILLING_ENABLED=true requires them, since no one could pay otherwise.
   * Read at startup, so a missing or malformed value stops the API with the
   * variable's name instead of failing a checkout.
   *
   * With billing on, a key that isn't a live one is refused unless
   * BILLING_ALLOW_STRIPE_TEST_MODE=true: a test card would buy a real plan,
   * and the first start with billing on can't be taken back. The rule doesn't
   * depend on NODE_ENV, so a server that forgot to set it is covered too.
   */
  get stripe(): StripeSettings | null {
    const get = (name: string) =>
      this.configService.get<string>(name)?.trim() || null;
    const values = {
      secretKey: get("STRIPE_SECRET_KEY"),
      webhookSecret: get("STRIPE_WEBHOOK_SECRET"),
      proMonthlyPrice: get("STRIPE_PRICE_PRO_MONTHLY"),
      proYearlyPrice: get("STRIPE_PRICE_PRO_YEARLY"),
      // The monthly add-on keeps the name it had before yearly add-ons.
      storageAddonMonthlyPrice: get("STRIPE_PRICE_STORAGE_ADDON"),
      storageAddonYearlyPrice: get("STRIPE_PRICE_STORAGE_ADDON_YEARLY"),
    };
    const names: Record<keyof typeof values, string> = {
      secretKey: "STRIPE_SECRET_KEY",
      webhookSecret: "STRIPE_WEBHOOK_SECRET",
      proMonthlyPrice: "STRIPE_PRICE_PRO_MONTHLY",
      proYearlyPrice: "STRIPE_PRICE_PRO_YEARLY",
      storageAddonMonthlyPrice: "STRIPE_PRICE_STORAGE_ADDON",
      storageAddonYearlyPrice: "STRIPE_PRICE_STORAGE_ADDON_YEARLY",
    };
    const keys = Object.keys(values) as (keyof typeof values)[];
    const missing = keys.filter((key) => values[key] === null);
    const team = this.teamPrices;
    if (missing.length === keys.length && team === null) {
      if (this.billing.enabled) {
        throw new Error(
          `BILLING_ENABLED=true needs the Stripe settings: ${keys.map((key) => names[key]).join(", ")}.`,
        );
      }
      return null;
    }
    if (missing.length > 0) {
      throw new Error(
        `Stripe settings must be set together; missing ${missing.map((key) => names[key]).join(", ")}.`,
      );
    }
    const settings = values as Record<keyof typeof values, string>;
    const expectPrefix = (key: keyof typeof values, prefixes: string[]) => {
      if (!prefixes.some((prefix) => settings[key].startsWith(prefix))) {
        throw new Error(
          `${names[key]} must start with ${prefixes.join(" or ")}.`,
        );
      }
    };
    expectPrefix("secretKey", ["sk_", "rk_"]);
    expectPrefix("webhookSecret", ["whsec_"]);
    expectPrefix("proMonthlyPrice", ["price_"]);
    expectPrefix("proYearlyPrice", ["price_"]);
    expectPrefix("storageAddonMonthlyPrice", ["price_"]);
    expectPrefix("storageAddonYearlyPrice", ["price_"]);
    const portalConfiguration = get("STRIPE_PORTAL_CONFIGURATION");
    if (portalConfiguration && !portalConfiguration.startsWith("bpc_")) {
      throw new Error("STRIPE_PORTAL_CONFIGURATION must start with bpc_.");
    }
    const livemode = /^(sk|rk)_live_/.test(settings.secretKey);
    if (
      this.billing.enabled &&
      !livemode &&
      this.configService.get("BILLING_ALLOW_STRIPE_TEST_MODE") !== "true"
    ) {
      throw new Error(
        "BILLING_ENABLED=true needs a live STRIPE_SECRET_KEY: with a test key, anyone could get a paid plan with a test card. On a local or staging server, set BILLING_ALLOW_STRIPE_TEST_MODE=true to use test mode.",
      );
    }
    const publishableKey = get("STRIPE_PUBLISHABLE_KEY");
    const expected = livemode ? "pk_live_" : "pk_test_";
    if (publishableKey && !publishableKey.startsWith(expected)) {
      throw new Error(
        `STRIPE_PUBLISHABLE_KEY must start with ${expected}, as STRIPE_SECRET_KEY is a ${livemode ? "live" : "test"}-mode key.`,
      );
    }
    return {
      ...settings,
      publishableKey,
      team,
      livemode,
      portalConfiguration,
    };
  }

  /**
   * Key for signing project export cursors, so a client cannot write its own
   * cursor. Required in production; development and tests use a fixed key.
   */
  get exportCursorSecret(): string {
    const secret = this.configService.get<string>("EXPORT_CURSOR_SECRET");
    if (secret) return secret;
    if (this.isProduction) {
      throw new Error("EXPORT_CURSOR_SECRET must be set in production.");
    }
    return "loreum-development-export-cursor-key";
  }

  /**
   * How long the signed image links in a project export work, in seconds:
   * long enough to download a large first backup. IMAGE_LINK_TTL_SECONDS,
   * from 60 to 7 days (R2's limit); 1 hour by default.
   */
  get imageLinkTtlSeconds(): number {
    const value = parseInt(
      this.configService.get<string>("IMAGE_LINK_TTL_SECONDS") ?? "",
      10,
    );
    return Number.isFinite(value) && value >= 60 && value <= 7 * 24 * 3600
      ? value
      : 3600;
  }

  /**
   * Prefix of every BullMQ key (BULLMQ_PREFIX), and of the channels on which
   * API processes talk to each other. The default is BullMQ's own, "bull", so
   * existing queues keep their keys. Loreum processes that share a
   * Redis server keep separate queues only with different prefixes: a test
   * run or a review API must not run another process's jobs.
   */
  get queuePrefix(): string {
    const prefix = this.configService.get<string>("BULLMQ_PREFIX")?.trim();
    if (!prefix) return "bull";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(prefix)) {
      throw new Error(
        "BULLMQ_PREFIX may hold only letters, digits, hyphens, and underscores.",
      );
    }
    return prefix;
  }

  /**
   * The blue/green slot this process belongs to (LOREUM_SLOT) and the file
   * that names the live slot (LOREUM_LIVE_SLOT_FILE), or null when the API
   * is not deployed in slots. ops/deploy/ecosystem.config.cjs sets both.
   * See QueueWorkerGate.
   */
  get deploymentSlot(): { slot: string; liveSlotFile: string } | null {
    const slot = this.configService.get<string>("LOREUM_SLOT")?.trim();
    const liveSlotFile = this.configService
      .get<string>("LOREUM_LIVE_SLOT_FILE")
      ?.trim();
    if (!slot && !liveSlotFile) return null;
    if (!slot || !liveSlotFile) {
      throw new Error(
        "LOREUM_SLOT and LOREUM_LIVE_SLOT_FILE must be set together.",
      );
    }
    if (!/^[a-z0-9-]{1,32}$/.test(slot)) {
      throw new Error(
        "LOREUM_SLOT may hold only lowercase letters, digits, and hyphens.",
      );
    }
    return { slot, liveSlotFile };
  }

  get jwt() {
    return {
      secret: this.jwtSecret,
      accessTTL: this.configService.get("JWT_ACCESS_TTL") ?? "2h",
      rotationMinutes: parseInt(
        this.configService.get("TOKEN_ROTATION_MINUTES") ?? "100",
        10,
      ),
    };
  }

  /**
   * The key that signs sessions, emailed codes, and links. In production a
   * missing or weak one stops startup: anyone who knew or guessed it could
   * sign in as anybody.
   */
  private get jwtSecret(): string {
    const secret = this.configService.getOrThrow<string>("JWT_SECRET");
    if (
      this.isProduction &&
      (secret.length < 32 ||
        secret.startsWith("change-me") ||
        new Set(secret).size < 10)
    ) {
      throw new Error(
        "JWT_SECRET must be a random value of at least 32 characters, such as the output of: openssl rand -hex 32",
      );
    }
    return secret;
  }

  get session() {
    return {
      ttlDays: parseInt(this.configService.get("SESSION_TTL_DAYS") ?? "60", 10),
    };
  }

  get cookies(): {
    httpOnly: boolean;
    secure: boolean;
    sameSite: "lax" | "strict" | "none";
    maxAge: number;
    path: string;
    domain?: string;
  } {
    const domain = this.configService.get("COOKIE_DOMAIN") ?? undefined;

    return {
      httpOnly: true,
      secure: this.isProduction,
      sameSite: "lax",
      maxAge: this.session.ttlDays * 24 * 60 * 60 * 1000,
      path: "/",
      ...(domain && { domain }),
    };
  }

  get google() {
    return {
      clientId: this.configService.getOrThrow<string>("GOOGLE_CLIENT_ID"),
      clientSecret: this.configService.getOrThrow<string>(
        "GOOGLE_CLIENT_SECRET",
      ),
      callbackUrl: this.configService.getOrThrow<string>("GOOGLE_CALLBACK_URL"),
    };
  }

  /** Discord sign-in, or null when DISCORD_CLIENT_ID is unset. */
  get discord(): OAuthClientSettings | null {
    return this.optionalOAuthClient("DISCORD");
  }

  /** LinkedIn sign-in, or null when LINKEDIN_CLIENT_ID is unset. */
  get linkedin(): OAuthClientSettings | null {
    return this.optionalOAuthClient("LINKEDIN");
  }

  /**
   * An optional sign-in provider's client: off when <PREFIX>_CLIENT_ID is
   * unset. Setting the ID without the secret or callback URL stops startup,
   * since the provider's button would otherwise appear and then fail.
   */
  private optionalOAuthClient(prefix: string): OAuthClientSettings | null {
    const get = (name: string) =>
      this.configService.get<string>(`${prefix}_${name}`)?.trim() || null;
    const clientId = get("CLIENT_ID");
    const clientSecret = get("CLIENT_SECRET");
    const callbackUrl = get("CALLBACK_URL");
    if (!clientId) {
      if (clientSecret || callbackUrl) {
        throw new Error(
          `${prefix}_CLIENT_ID must be set when ${prefix}_CLIENT_SECRET or ${prefix}_CALLBACK_URL is.`,
        );
      }
      return null;
    }
    if (!clientSecret || !callbackUrl) {
      throw new Error(
        `${prefix}_CLIENT_SECRET and ${prefix}_CALLBACK_URL must be set when ${prefix}_CLIENT_ID is.`,
      );
    }
    return { clientId, clientSecret, callbackUrl };
  }

  get redis() {
    return {
      url: this.configService.get("REDIS_URL") ?? "redis://localhost:6379",
    };
  }

  /**
   * The proxies whose forwarding headers decide a request's client address
   * (see common/client-ip.ts): a comma-separated list of "loopback",
   * "cloudflare" (Cloudflare's published edge ranges), IP addresses, and CIDR
   * ranges. Defaults to "loopback". An unknown entry stops startup, since a
   * typo would silently put every client in one rate-limit bucket.
   */
  get trustedProxies(): string[] {
    const raw = this.configService.get<string>("TRUST_PROXY")?.trim();
    const entries = (raw || "loopback")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean);
    const invalid = entries.filter((entry) => !isProxyTrustEntry(entry));
    if (invalid.length) {
      throw new Error(
        `TRUST_PROXY has ${invalid.map((e) => `"${e}"`).join(", ")}; use loopback, cloudflare, IP addresses, or CIDR ranges, separated by commas.`,
      );
    }
    return entries;
  }

  get observability() {
    const int = (name: string, fallback: number) => {
      const value = parseInt(this.configService.get(name) ?? "", 10);
      return Number.isFinite(value) && value > 0 ? value : fallback;
    };
    const metricsPort = this.configService.get<string>("METRICS_PORT")?.trim();
    const port = metricsPort ? Number(metricsPort) : null;
    if (
      port !== null &&
      !(Number.isInteger(port) && port >= 0 && port <= 65535)
    ) {
      throw new Error(
        `METRICS_PORT must be a port number, got "${metricsPort}".`,
      );
    }
    return {
      /**
       * Port of the Prometheus scrape server (see MetricsServer), which
       * listens on 127.0.0.1 only; null turns it off. 0 picks a free port,
       * which only tests use.
       */
      metricsPort: port,
      /** Where alerts are posted, alongside or instead of email. */
      alertWebhookUrl:
        this.configService.get<string>("ALERT_WEBHOOK_URL") || null,
      abuse: {
        /** Rate-limit refusals for one client within 5 minutes. */
        throttledPerFiveMinutes: int("ABUSE_THROTTLED_PER_5_MIN", 100),
        /** Image bytes served to one client within an hour. */
        imageBytesPerHour: int("ABUSE_IMAGE_GIB_PER_HOUR", 5) * 1024 ** 3,
        /**
         * JSON exports requested by one client within a day, and archives
         * it requested past their projects' daily limits.
         */
        exportsPerDay: int("ABUSE_EXPORTS_PER_DAY", 50),
        /** Co-editing sockets refused or closed for one client in 5 minutes. */
        socketRefusalsPerFiveMinutes: int(
          "ABUSE_SOCKET_REFUSALS_PER_5_MIN",
          50,
        ),
      },
    };
  }

  /**
   * Outbound email over SMTP (see OutboundMail). Without SMTP_HOST nothing is
   * sent and each email is logged instead. Port 465 uses implicit TLS; any
   * other port must upgrade with STARTTLS, so credentials never cross the
   * network unencrypted.
   */
  get mail() {
    const get = (name: string) =>
      this.configService.get<string>(name)?.trim() || null;
    const host = get("SMTP_HOST");
    const port = get("SMTP_PORT");
    const user = get("SMTP_USER");
    const password = get("SMTP_PASSWORD");
    const from = get("MAIL_FROM");
    const alertTo = (get("ALERT_EMAIL_TO") ?? "")
      .split(",")
      .map((address) => address.trim())
      .filter(Boolean);
    if (!host && (port || user || password)) {
      throw new Error(
        "SMTP_HOST must be set when SMTP_PORT, SMTP_USER, or SMTP_PASSWORD is.",
      );
    }
    if (host && !from) {
      throw new Error("MAIL_FROM must be set when SMTP_HOST is.");
    }
    if (!user !== !password) {
      throw new Error("SMTP_USER and SMTP_PASSWORD must be set together.");
    }
    const portNumber = port === null ? 465 : Number(port);
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      throw new Error(`SMTP_PORT must be a port number, got "${port}".`);
    }
    const userEmail = get("USER_EMAIL_ENABLED");
    if (userEmail !== null && userEmail !== "true" && userEmail !== "false") {
      throw new Error(
        `USER_EMAIL_ENABLED must be "true" or "false", got "${userEmail}".`,
      );
    }
    if (userEmail === "true" && !host && this.isProduction) {
      throw new Error("SMTP_HOST must be set when USER_EMAIL_ENABLED is true.");
    }
    return {
      smtp: host
        ? {
            host,
            port: portNumber,
            auth: user && password ? { user, pass: password } : null,
          }
        : null,
      from: from ?? "",
      /**
       * ALERT_EMAIL_TO: where operator alerts go while no admin has turned
       * them on (see OperatorRecipients). Kept for one release so a deploy
       * never leaves alerts without a recipient; remove it once an admin has
       * opted in.
       */
      alertTo,
      /**
       * USER_EMAIL_ENABLED: the operator set up mail to any user's address,
       * which accounts created through Discord or LinkedIn need for their
       * verification code. Those providers are off without it. Outside
       * production SMTP_HOST may stay unset, but OutboundMail then logs only
       * the subject, so trying those sign-ups locally needs real SMTP.
       */
      userEmailEnabled: userEmail === "true",
    };
  }

  get database() {
    return {
      url: this.configService.getOrThrow<string>("DATABASE_URL"),
    };
  }
}
