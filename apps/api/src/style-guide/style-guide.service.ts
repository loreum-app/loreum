import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { AuditLedgerService } from "../audit/audit-ledger.service";
import { AuditContext } from "../audit/audit.types";
import { assertAsExpected } from "../audit/expected-values";
import { UpdateStyleGuideDto } from "./dto/update-style-guide.dto";

/** What a world without a style guide is shown: every field empty. */
const NOTHING_WRITTEN: Record<
  Exclude<keyof UpdateStyleGuideDto, "expected">,
  null
> = {
  pov: null,
  tense: null,
  voice: null,
  tone: null,
  pacing: null,
  dialogueRules: null,
  proseStyle: null,
  vocabulary: null,
  customRules: null,
};

@Injectable()
export class StyleGuideService {
  constructor(
    private prisma: PrismaService,
    private auditLedger: AuditLedgerService,
  ) {}

  async findByProject(projectId: string) {
    return this.prisma.styleGuide.findUnique({
      where: { projectId },
    });
  }

  async upsert(
    projectId: string,
    dto: UpdateStyleGuideDto,
    audit?: AuditContext,
  ) {
    // undefined leaves a field unchanged; null clears it.
    const data = Object.fromEntries(
      Object.entries({
        pov: dto.pov,
        tense: dto.tense,
        voice: dto.voice,
        tone: dto.tone,
        pacing: dto.pacing,
        dialogueRules: dto.dialogueRules,
        proseStyle: dto.proseStyle,
        vocabulary: dto.vocabulary,
        customRules: dto.customRules,
      }).filter(([, v]) => v !== undefined),
    );

    return this.auditLedger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(
        projectId,
        "StyleGuide",
        projectId,
        "update",
      );
      const existed = await tx.styleGuide.findUnique({
        where: { projectId },
      });
      await assertAsExpected(dto.expected, () =>
        Promise.resolve(existed ?? NOTHING_WRITTEN),
      );

      const result = await tx.styleGuide.upsert({
        where: { projectId },
        create: { projectId, ...data },
        update: data,
      });

      await ledger.record({
        projectId,
        operation: existed ? "UPDATE" : "CREATE",
        model: "StyleGuide",
        targetId: projectId,
        before,
      });

      return result;
    });
  }
}
