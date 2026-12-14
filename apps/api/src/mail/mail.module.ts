import { Global, Module } from "@nestjs/common";
import { OutboundMail } from "./outbound-mail";

/** Outbound email. Global: alerts are raised from several modules. */
@Global()
@Module({ providers: [OutboundMail], exports: [OutboundMail] })
export class MailModule {}
