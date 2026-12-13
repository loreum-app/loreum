import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  parseReferences,
  referenceKey,
  snippetAround,
} from "@loreum/references";
import type {
  Backlink,
  ReferenceTarget,
  ReferenceSource,
  UnresolvedReferenceSource,
} from "@loreum/types";
import { PrismaService } from "../prisma/prisma.service";
import { PUBLIC_REFERENCE_WHERE } from "./public-fields";
import { EntityImageUrls } from "../images/entity-image-urls";
import {
  NameVisibility,
  parentheticalAlias,
  readSourceTexts,
  resolveTargets,
  Resolution,
  SourceModel,
  TargetModel,
} from "./reference-index";

export type SourceInfo = ReferenceSource;
export type UnresolvedSource = UnresolvedReferenceSource;

export const TARGET_MODELS: TargetModel[] = [
  "Entity",
  "LoreArticle",
  "TimelineEvent",
];
const MAX_RESOLVE = 200;

@Injectable()
export class ReferencesService {
  constructor(
    private prisma: PrismaService,
    private imageUrls: EntityImageUrls,
  ) {}

  /**
   * What a list of written targets refers to in this project, right now.
   * Public callers pass includeSecretNames false, so a secret other name
   * resolves to nothing for them.
   */
  async resolve(
    projectId: string,
    targets: string[],
    visibility: NameVisibility,
    options: { suggest?: boolean } = {},
  ): Promise<Record<string, Resolution>> {
    const unique = [...new Set(targets.map((t) => t.trim()).filter(Boolean))];
    if (unique.length > MAX_RESOLVE) {
      throw new BadRequestException(
        `Resolve at most ${MAX_RESOLVE} targets at a time.`,
      );
    }
    // Previews show each target's image, by the same rule as every read.
    return this.imageUrls.resolve(
      Object.fromEntries(
        await resolveTargets(
          this.prisma,
          projectId,
          unique,
          visibility,
          options,
        ),
      ),
    );
  }

  /**
   * Records whose text links to the target by any of its names, grouped by
   * record, with a snippet per mention. Public callers never see references
   * written in secrets, or references through a secret other name.
   */
  async backlinks(
    projectId: string,
    targetModel: TargetModel,
    targetId: string,
    { includePrivate }: { includePrivate: boolean },
  ): Promise<Backlink[]> {
    const visibility = { includeSecretNames: includePrivate };
    const names = await this.targetNames(
      projectId,
      targetModel,
      targetId,
      visibility,
    );
    const keys = [
      ...new Set(
        names.flatMap((name) => {
          const alias = parentheticalAlias(name);
          return alias
            ? [referenceKey(name), referenceKey(alias)]
            : [referenceKey(name)];
        }),
      ),
    ];
    const refs = await this.prisma.contentReference.findMany({
      where: {
        projectId,
        OR: [{ targetKey: { in: keys } }, { nameKey: { in: keys } }],
        ...(includePrivate ? {} : { AND: [PUBLIC_REFERENCE_WHERE] }),
      },
      orderBy: [{ sourceId: "asc" }, { field: "asc" }, { position: "asc" }],
    });
    if (!refs.length) return [];

    const resolved = await resolveTargets(
      this.prisma,
      projectId,
      refs.map((r) => r.target),
      visibility,
    );
    const pointing = refs.filter((r) => {
      const res = resolved.get(r.target);
      const self = r.sourceModel === targetModel && r.sourceId === targetId;
      return (
        !self &&
        res?.status === "resolved" &&
        res.target.model === targetModel &&
        res.target.id === targetId
      );
    });
    return this.groupWithSnippets(pointing);
  }

  /** References in the project that point at nothing, or at more than one thing. */
  async unresolved(projectId: string): Promise<UnresolvedSource[]> {
    const refs = await this.prisma.contentReference.findMany({
      where: { projectId },
      orderBy: [{ sourceId: "asc" }, { field: "asc" }, { position: "asc" }],
    });
    const resolved = await resolveTargets(
      this.prisma,
      projectId,
      refs.map((r) => r.target),
      { includeSecretNames: true },
      { suggest: true },
    );
    const broken = refs.filter(
      (r) => resolved.get(r.target)?.status !== "resolved",
    );
    const sources = await this.loadSources(broken);

    const grouped = new Map<string, UnresolvedSource>();
    for (const ref of broken) {
      const source = sources.get(`${ref.sourceModel}:${ref.sourceId}`);
      if (!source) continue;
      const res = resolved.get(ref.target)!;
      const entry = grouped.get(`${ref.sourceModel}:${ref.sourceId}`) ?? {
        source,
        references: [],
      };
      entry.references.push({
        field: ref.field,
        target: ref.target,
        label: ref.label,
        isPrivate: ref.isPrivate,
        status: res.status === "ambiguous" ? "ambiguous" : "unresolved",
        candidates: res.status === "ambiguous" ? res.candidates : [],
        suggestions: res.status === "unresolved" ? (res.suggestions ?? []) : [],
      });
      grouped.set(`${ref.sourceModel}:${ref.sourceId}`, entry);
    }
    return this.imageUrls.resolve([...grouped.values()]);
  }

  /**
   * The references a record's text holds now, sorted into what resolved and
   * what didn't. MCP write tools return this so an AI can fix its text.
   */
  async reportForSource(
    projectId: string,
    model: SourceModel,
    id: string,
  ): Promise<{
    resolved: {
      target: string;
      resolvesTo: { model: TargetModel; name: string; id: string };
    }[];
    unresolved: {
      target: string;
      field: string;
      didYouMean: { model: TargetModel; name: string; kind: string }[];
    }[];
    ambiguous: {
      target: string;
      field: string;
      candidates: { model: TargetModel; name: string; kind: string }[];
    }[];
  }> {
    const refs = await this.prisma.contentReference.findMany({
      where: { projectId, sourceModel: model, sourceId: id },
      orderBy: [{ field: "asc" }, { position: "asc" }],
    });
    const resolved = await resolveTargets(
      this.prisma,
      projectId,
      refs.map((r) => r.target),
      { includeSecretNames: true },
      { suggest: true },
    );
    const brief = (c: ReferenceTarget) => ({
      model: c.model,
      name: c.name,
      kind: c.itemTypeName ?? c.kind,
    });
    const report = {
      resolved: [] as {
        target: string;
        resolvesTo: { model: TargetModel; name: string; id: string };
      }[],
      unresolved: [] as {
        target: string;
        field: string;
        didYouMean: { model: TargetModel; name: string; kind: string }[];
      }[],
      ambiguous: [] as {
        target: string;
        field: string;
        candidates: { model: TargetModel; name: string; kind: string }[];
      }[],
    };
    for (const ref of refs) {
      const res = resolved.get(ref.target)!;
      if (res.status === "resolved") {
        report.resolved.push({
          target: ref.target,
          resolvesTo: {
            model: res.target.model,
            name: res.target.name,
            id: res.target.id,
          },
        });
      } else if (res.status === "ambiguous") {
        report.ambiguous.push({
          target: ref.target,
          field: ref.field,
          candidates: res.candidates.map(brief),
        });
      } else {
        report.unresolved.push({
          target: ref.target,
          field: ref.field,
          didYouMean: (res.suggestions ?? []).map(brief),
        });
      }
    }
    return report;
  }

  /** The names a target can be referenced by: its own, and an entity's other names. */
  private async targetNames(
    projectId: string,
    model: TargetModel,
    id: string,
    { includeSecretNames }: NameVisibility,
  ): Promise<string[]> {
    if (model === "Entity") {
      const entity = await this.prisma.entity.findFirst({
        where: { id, projectId },
        select: {
          name: true,
          names: {
            where: includeSecretNames ? {} : { secret: false },
            select: { name: true },
          },
        },
      });
      if (!entity) throw new NotFoundException("Target not found");
      return [entity.name, ...entity.names.map((n) => n.name)];
    }
    const row =
      model === "LoreArticle"
        ? await this.prisma.loreArticle
            .findFirst({ where: { id, projectId }, select: { title: true } })
            .then((r) => r && { name: r.title })
        : await this.prisma.timelineEvent.findFirst({
            where: { id, projectId },
            select: { name: true },
          });
    if (!row) throw new NotFoundException("Target not found");
    return [row.name];
  }

  private async groupWithSnippets(
    refs: {
      sourceModel: string;
      sourceId: string;
      field: string;
      position: number;
      target: string;
      label: string | null;
    }[],
  ): Promise<Backlink[]> {
    const sources = await this.loadSources(refs);
    const out = new Map<string, Backlink>();
    const texts = new Map<string, Map<string, string>>();

    for (const ref of refs) {
      const key = `${ref.sourceModel}:${ref.sourceId}`;
      const source = sources.get(key);
      if (!source) continue;
      if (!texts.has(key)) {
        const read = await readSourceTexts(
          this.prisma,
          source.model,
          source.id,
        );
        texts.set(key, new Map((read ?? []).map((t) => [t.field, t.text])));
      }
      const text = texts.get(key)!.get(ref.field) ?? "";
      const span = parseReferences(text).find((r) => r.start === ref.position);
      if (!span) continue;
      const backlink = out.get(key) ?? { source, mentions: [] };
      backlink.mentions.push({
        field: ref.field,
        snippet: snippetAround(text, span),
      });
      out.set(key, backlink);
    }
    return [...out.values()].sort((a, b) =>
      a.source.title.localeCompare(b.source.title),
    );
  }

  /** Display and link data for the records the references were written in. */
  private async loadSources(
    refs: { sourceModel: string; sourceId: string }[],
  ): Promise<Map<string, SourceInfo>> {
    const ids = (model: SourceModel) => [
      ...new Set(
        refs.filter((r) => r.sourceModel === model).map((r) => r.sourceId),
      ),
    ];
    const out = new Map<string, SourceInfo>();
    const put = (info: SourceInfo) => out.set(`${info.model}:${info.id}`, info);
    const base = {
      slug: null,
      entityType: null,
      itemTypeSlug: null,
      parent: null,
    };

    const [entities, lore, events, plotlines, points, works, chapters, scenes] =
      await Promise.all([
        this.prisma.entity.findMany({
          where: { id: { in: ids("Entity") } },
          select: {
            id: true,
            name: true,
            slug: true,
            type: true,
            item: { select: { itemType: { select: { slug: true } } } },
          },
        }),
        this.prisma.loreArticle.findMany({
          where: { id: { in: ids("LoreArticle") } },
          select: { id: true, title: true, slug: true },
        }),
        this.prisma.timelineEvent.findMany({
          where: { id: { in: ids("TimelineEvent") } },
          select: { id: true, name: true },
        }),
        this.prisma.plotline.findMany({
          where: { id: { in: ids("Plotline") } },
          select: { id: true, name: true, slug: true },
        }),
        this.prisma.plotPoint.findMany({
          where: { id: { in: ids("PlotPoint") } },
          select: {
            id: true,
            title: true,
            plotline: { select: { id: true, name: true, slug: true } },
          },
        }),
        this.prisma.work.findMany({
          where: { id: { in: ids("Work") } },
          select: { id: true, title: true, slug: true },
        }),
        this.prisma.chapter.findMany({
          where: { id: { in: ids("Chapter") } },
          select: {
            id: true,
            title: true,
            work: { select: { id: true, title: true, slug: true } },
          },
        }),
        this.prisma.scene.findMany({
          where: { id: { in: ids("Scene") } },
          select: {
            id: true,
            title: true,
            sequenceNumber: true,
            chapter: {
              select: {
                work: { select: { id: true, title: true, slug: true } },
              },
            },
          },
        }),
      ]);

    for (const e of entities) {
      put({
        ...base,
        model: "Entity",
        id: e.id,
        title: e.name,
        slug: e.slug,
        entityType: e.type,
        itemTypeSlug: e.item?.itemType?.slug ?? null,
      });
    }
    for (const a of lore)
      put({
        ...base,
        model: "LoreArticle",
        id: a.id,
        title: a.title,
        slug: a.slug,
      });
    for (const ev of events)
      put({ ...base, model: "TimelineEvent", id: ev.id, title: ev.name });
    for (const p of plotlines)
      put({
        ...base,
        model: "Plotline",
        id: p.id,
        title: p.name,
        slug: p.slug,
      });
    for (const p of points) {
      put({
        ...base,
        model: "PlotPoint",
        id: p.id,
        title: p.title,
        parent: {
          model: "Plotline",
          id: p.plotline.id,
          title: p.plotline.name,
          slug: p.plotline.slug,
        },
      });
    }
    for (const w of works)
      put({ ...base, model: "Work", id: w.id, title: w.title, slug: w.slug });
    for (const c of chapters) {
      put({
        ...base,
        model: "Chapter",
        id: c.id,
        title: c.title,
        parent: {
          model: "Work",
          id: c.work.id,
          title: c.work.title,
          slug: c.work.slug,
        },
      });
    }
    for (const s of scenes) {
      const work = s.chapter.work;
      put({
        ...base,
        model: "Scene",
        id: s.id,
        title: s.title ?? `Scene ${s.sequenceNumber}`,
        parent: {
          model: "Work",
          id: work.id,
          title: work.title,
          slug: work.slug,
        },
      });
    }
    return out;
  }
}

export function isTargetModel(value: string): value is TargetModel {
  return (TARGET_MODELS as string[]).includes(value);
}
