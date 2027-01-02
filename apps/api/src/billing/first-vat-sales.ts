import { Injectable, Logger } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type Stripe from "stripe";
import type { FirstVatSale, Prisma } from "../../generated/prisma/client";
import type { OutgoingMessage } from "../mail/outbound-mail";
import { OperatorRecipients } from "../observability/operator-recipients";
import { PrismaService } from "../prisma/prisma.service";

/** Where VAT has its own registration for a seller outside both. */
export type VatRegion = "EU" | "UK";

/**
 * The EU's members as Stripe names them, and Monaco, which France taxes as
 * its own.
 */
const EU_COUNTRIES = new Set(
  (
    "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK " +
    "SI ES SE MC"
  ).split(" "),
);
/** GB includes Northern Ireland, and the UK taxes the Isle of Man as its own. */
const UK_COUNTRIES = new Set(["GB", "IM"]);

const DAY_MS = 24 * 60 * 60_000;

export function vatRegionOf(country: string): VatRegion | null {
  if (EU_COUNTRIES.has(country)) return "EU";
  return UK_COUNTRIES.has(country) ? "UK" : null;
}

/**
 * The last day to register after a first sale: in the EU the 10th of the
 * month after it, in the UK 30 days after it. Days are in UTC.
 */
export function registerBy(region: VatRegion, soldAt: Date): Date {
  const [year, month, day] = [
    soldAt.getUTCFullYear(),
    soldAt.getUTCMonth(),
    soldAt.getUTCDate(),
  ];
  return region === "EU"
    ? new Date(Date.UTC(year, month + 1, 10))
    : new Date(Date.UTC(year, month, day) + 30 * DAY_MS);
}

/**
 * Notices the first paid sale to a customer in the EU, and the first in the
 * UK, and emails the operators once about each. The table's primary key
 * makes a sale the first, and the email's idempotency key makes OutboundMail
 * send it once, however often Stripe reports the sale.
 */
@Injectable()
export class FirstVatSales {
  private readonly logger = new Logger(FirstVatSales.name);

  constructor(
    private prisma: PrismaService,
    private events: EventEmitter2,
    private recipients: OperatorRecipients,
  ) {}

  /** Records the invoice when it is a region's first paid one. */
  async record(
    tx: Prisma.TransactionClient,
    invoice: Stripe.Invoice,
  ): Promise<boolean> {
    if (invoice.status !== "paid" || invoice.amount_paid <= 0) return false;
    const country = invoice.customer_address?.country;
    const paidAt = invoice.status_transitions.paid_at;
    if (!country || paidAt === null) return false;
    const region = vatRegionOf(country);
    if (!region) return false;
    const soldAt = new Date(paidAt * 1000);
    const { count } = await tx.firstVatSale.createMany({
      data: [
        {
          region,
          country,
          invoiceId: invoice.id,
          soldAt,
          registerBy: registerBy(region, soldAt),
        },
      ],
      skipDuplicates: true,
    });
    return count > 0;
  }

  /**
   * Queues the email for each recorded sale that has none. Runs after a sale
   * is recorded, and hourly in case the email couldn't be queued or nobody
   * received operator alerts yet. Once a try is recorded, the queue's own
   * retries finish it. Never throws: the sale is saved already.
   */
  async notify(): Promise<void> {
    try {
      const sales = await this.prisma.firstVatSale.findMany();
      if (sales.length === 0) return;
      const tried = await this.prisma.outboundEmail.findMany({
        where: { idempotencyKey: { in: sales.map(emailKey) } },
        select: { idempotencyKey: true },
      });
      const keys = new Set(tried.map((email) => email.idempotencyKey));
      const unsent = sales.filter((sale) => !keys.has(emailKey(sale)));
      if (unsent.length === 0) return;
      const to = await this.recipients.list();
      if (to.length === 0) {
        this.logger.warn(
          "A first VAT sale is waiting to be emailed, and no one receives operator alerts",
        );
        return;
      }
      for (const sale of unsent) {
        this.events.emit("email.send", noticeOf(sale, to));
      }
    } catch (error) {
      this.logger.error(
        `Couldn't email about a first VAT sale: ${(error as Error).message}`,
      );
    }
  }
}

function emailKey(sale: FirstVatSale): string {
  return `first-vat-sale-${sale.region}`;
}

function noticeOf(sale: FirstVatSale, to: readonly string[]): OutgoingMessage {
  const country =
    new Intl.DisplayNames("en", { type: "region" }).of(sale.country) ??
    sale.country;
  const soldOn = dayOf(sale.soldAt);
  const deadline = dayOf(sale.registerBy);
  const register =
    sale.region === "EU"
      ? "the EU's VAT One Stop Shop (the non-Union scheme)"
      : "UK VAT";
  return {
    kind: "FIRST_VAT_SALE",
    periodKey: null,
    idempotencyKey: emailKey(sale),
    to,
    subject: `Register for ${sale.region} VAT by ${deadline}`,
    text: [
      `Loreum made its first paid sale to a customer in the ${sale.region} on ${soldOn}. The customer's country is ${country} (${sale.country}), and the Stripe invoice is ${sale.invoiceId}.`,
      `Register for ${register} by ${deadline}, then add the registration in Stripe Tax so Stripe charges the VAT.`,
    ].join("\n\n"),
  };
}

function dayOf(date: Date): string {
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}
