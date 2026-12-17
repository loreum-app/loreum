import { Injectable, Logger } from "@nestjs/common";
import type {
  OperatorAlertSettings,
  UpdateOperatorAlertSettingsRequest,
} from "@loreum/types";
import { AppConfig } from "../config/app.config";
import { PrismaService } from "../prisma/prisma.service";

/**
 * Owns the operator alert setting on admin accounts and decides who receives
 * operator alert emails: every account with the ADMIN
 * role that turned operator alerts on, at the address it chose or its
 * sign-in email. While no admin has, ALERT_EMAIL_TO receives them, so a
 * deploy never leaves alerts without a recipient.
 *
 * Alerts are often about an outage, and the database may be one of the
 * things that is down. When it cannot be read, the last list read is used,
 * or ALERT_EMAIL_TO before any list has been read.
 */
@Injectable()
export class OperatorRecipients {
  private readonly logger = new Logger(OperatorRecipients.name);
  private lastRead: string[] | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  /** The addresses, each once (compared without case); may be empty. */
  async list(): Promise<string[]> {
    const fallback = this.config.mail.alertTo;
    let admins: string[];
    try {
      admins = await this.optedInAdmins();
    } catch (error) {
      const using = this.lastRead ? "the last list read" : "ALERT_EMAIL_TO";
      this.logger.warn(
        `Could not read operator alert recipients (${(error as Error).message}); using ${using}`,
      );
      return this.lastRead ?? unique(fallback);
    }
    this.lastRead = admins.length ? admins : unique(fallback);
    return this.lastRead;
  }

  async settingsFor(userId: string): Promise<OperatorAlertSettings> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: SETTINGS_FIELDS,
    });
    return toSettings(user);
  }

  /** The caller checks that the account is an admin. */
  async updateSettings(
    userId: string,
    update: UpdateOperatorAlertSettingsRequest,
  ): Promise<OperatorAlertSettings> {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        operatorAlertsEnabled: update.enabled,
        operatorAlertEmail: update.email?.trim() || null,
      },
      select: SETTINGS_FIELDS,
    });
    return toSettings(user);
  }

  private async optedInAdmins(): Promise<string[]> {
    const admins = await this.prisma.user.findMany({
      // An admin's sign-in address counts only once it is verified; an
      // admin who has not verified can't change the setting anyway.
      where: {
        operatorAlertsEnabled: true,
        roles: { has: "ADMIN" },
        emailVerified: true,
      },
      select: { email: true, operatorAlertEmail: true },
      orderBy: { createdAt: "asc" },
    });
    return unique(
      admins.map((admin) => admin.operatorAlertEmail ?? admin.email),
    );
  }
}

const SETTINGS_FIELDS = {
  email: true,
  operatorAlertsEnabled: true,
  operatorAlertEmail: true,
} as const;

function toSettings(user: {
  email: string;
  operatorAlertsEnabled: boolean;
  operatorAlertEmail: string | null;
}): OperatorAlertSettings {
  return {
    enabled: user.operatorAlertsEnabled,
    email: user.operatorAlertEmail,
    signInEmail: user.email,
  };
}

function unique(addresses: readonly string[]): string[] {
  const seen = new Set<string>();
  return addresses.filter((address) => {
    const key = address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
