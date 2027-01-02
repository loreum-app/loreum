import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  showAsOf,
  shownNumber,
  type StoryCutoff,
} from "../projects/story-cutoff";
import type { Visibility } from "../world-access/visibility";
import {
  parseReferences,
  referenceKey,
  snippetAround,
  splitTarget,
} from "@loreum/references";
import type {
  Backlink,
  ReferenceTarget,
  ReferenceSource,
  UnresolvedReferenceSource,
} from "@loreum/types";
import { secretRowsWhere, type SecretsShown } from "../entities/shown-secrets";
import { AppConfig } from "../config/app.config";
import type { Prisma } from "../../generated/prisma/client";
import { withoutMarkers } from "../sections/section-text";
import { PrismaService } from "../prisma/prisma.service";
import {
  PLAYER_REFERENCE_WHERE,
  PUBLIC_REFERENCE_WHERE,
} from "./public-fields";
import { EntityImageUrls } from "../images/entity-image-urls";
import {
  NameVisibility,
  parentheticalAlias,
  readSourceTexts,
  resolveTargets,
  Resolution,
  shownReferenceField,
  SourceModel,
  TargetModel,
} from "./reference-index";

export type SourceInfo = ReferenceSource;
export type UnresolvedSource = UnresolvedReferenceSource;

export const TARGET_MODELS: TargetModel[] = [
  "Entity",
  "LoreArticle",
  "TimelineEvent",
  "Quest",
];
export const MAX_RESOLVE = 200;

@Injectable()
export class ReferencesService {
  constructor(
    private prisma: PrismaService,
    private imageUrls: EntityImageUrls,
    private config: AppConfig,
  ) {}

  /** Quests and conversations have no pages while QUESTS_ENABLED is off. */
  private nameVisibility(includeSecretNames: SecretsShown): NameVisibility {
    return { includeSecretNames, includeQuests: this.config.quests.enabled };
  }

  /**
   * What a list of written targets refers to in this project, right now, as
   * the reader may see it: for a restricted reader a secret other name or a
   * hidden record resolves to nothing, so the link reads as plain text.
   */
  async resolve(
    projectId: string,
    targets: string[],
    reader: Visibility,
    options: { suggest?: boolean } = {},
  ): Promise<Record<string, Resolution>> {
    const visibility = this.nameVisibility(reader.shownSecrets);
    const unique = [...new Set(targets.map((t) => t.trim()).filter(Boolean))];
    if (unique.length > MAX_RESOLVE) {
      throw new BadRequestException(
        `Resolve at most ${MAX_RESOLVE} targets at a time.`,
      );
    }
    const resolved = await resolveTargets(
      this.prisma,
      projectId,
      unique,
      visibility,
      options,
    );
    const shown = reader.hidden
      ? await this.withoutHidden(projectId, resolved, reader.hidden, reader)
      : resolved;
    // Previews show each target's image, by the same rule as every read.
    return this.imageUrls.resolve(Object.fromEntries(shown));
  }

  /**
   * Resolutions as the public wiki may show them under the world's cutoff
   * (see story-cutoff.ts): a hidden event or lore article, or an entity named
   * only by an other name that starts after the cutoff, resolves to nothing.
   */
  private async withoutHidden(
    projectId: string,
    resolved: Map<string, Resolution>,
    cutoff: StoryCutoff,
    reader: Visibility,
  ): Promise<Map<string, Resolution>> {
    const hiddenNames = cutoff.names.size
      ? await this.prisma.entityName.findMany({
          where: { id: { in: [...cutoff.names] } },
          select: { entityId: true, name: true },
        })
      : [];
    // A reference can name a record by its whole name or by the words in its
    // trailing parenthesis (see parentheticalAlias), so each name answers to
    // both keys here.
    const nameKeys = (name: string) => {
      const alias = parentheticalAlias(name);
      return alias
        ? [referenceKey(name), referenceKey(alias)]
        : [referenceKey(name)];
    };
    const hiddenKeys = new Set(
      hiddenNames.flatMap((n) =>
        nameKeys(n.name).map((key) => `${n.entityId}\n${key}`),
      ),
    );
    const shownNames = await this.prisma.entityName.findMany({
      where: { entity: { projectId }, ...reader.where.knownName() },
      select: { entityId: true, name: true },
    });
    const shownKeys = new Set(
      shownNames.flatMap((n) =>
        nameKeys(n.name).map((key) => `${n.entityId}\n${key}`),
      ),
    );
    const visible = (written: string, target: ReferenceTarget) => {
      // An entity whose life starts after the cutoff is hidden like a secret.
      if (target.model === "Entity" && cutoff.entities.has(target.id)) {
        return false;
      }
      if (target.model === "TimelineEvent")
        return !cutoff.events.has(target.id);
      if (target.model === "LoreArticle") return !cutoff.lore.has(target.id);
      if (target.model === "Quest") return !cutoff.quests.has(target.id);
      const key = referenceKey(splitTarget(written).name);
      const viaShownName = shownKeys.has(`${target.id}\n${key}`);
      // An entity that goes by another name at the cutoff can't be linked by
      // its main name, which may be a later one.
      const viaMain =
        nameKeys(target.name).includes(key) ||
        referenceKey(written) === referenceKey(target.name);
      if (viaMain && !viaShownName) return !cutoff.asOf.has(target.id);
      const viaHidden = hiddenKeys.has(`${target.id}\n${key}`);
      return !viaHidden || viaShownName;
    };
    const out = new Map<string, Resolution>();
    for (const [written, resolution] of resolved) {
      if (resolution.status === "resolved") {
        out.set(
          written,
          visible(written, resolution.target)
            ? resolution
            : { status: "unresolved" },
        );
      } else if (resolution.status === "ambiguous") {
        const candidates = resolution.candidates.filter((c) =>
          visible(written, c),
        );
        out.set(
          written,
          candidates.length === 0
            ? { status: "unresolved" }
            : candidates.length === 1
              ? { status: "resolved", target: candidates[0]! }
              : { status: "ambiguous", candidates },
        );
      } else {
        out.set(written, resolution);
      }
    }
    return out;
  }

  /**
   * Records whose text links to the target by any of its names, grouped by
   * record, with a snippet per mention. Public callers never see references
   * written in secrets, or references through a secret other name. A
   * restricted reader sees a reference in a secret section only when they may
   * read the section.
   */
  async backlinks(
    projectId: string,
    targetModel: TargetModel,
    targetId: string,
    reader: Visibility,
  ): Promise<Backlink[]> {
    const includePrivate = !reader.restricted;
    if (reader.hides(targetId)) return [];
    const visibility = this.nameVisibility(reader.shownSecrets);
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
        ...(!includePrivate && { AND: [readableReferences(reader)] }),
      },
      orderBy: [{ sourceId: "asc" }, { field: "asc" }, { position: "asc" }],
    });
    if (!refs.length) return [];

    const all = await resolveTargets(
      this.prisma,
      projectId,
      refs.map((r) => r.target),
      visibility,
    );
    // A restricted reader doesn't count a mention through a name or of a
    // record they may not see.
    const resolved = reader.hidden
      ? await this.withoutHidden(projectId, all, reader.hidden, reader)
      : all;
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
    // Mentions in records the reader may not see are left out.
    const shown = pointing.filter((r) => !reader.hides(r.sourceId));
    if (!reader.restricted) return this.groupWithSnippets(shown, null);
    const sections = await reader.sectionsNow(
      shown.flatMap((r) => r.sectionId ?? []),
    );
    return this.groupWithSnippets(
      shown,
      new Map(sections.map(({ id, body }) => [id, body])),
      reader.hidden,
    );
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
      this.nameVisibility(true),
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
        field: shownReferenceField(ref.field),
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

  /** The records that one text field of a world's records links to. */
  async linkedFrom(
    projectId: string,
    sourceModel: SourceModel,
    field: string,
  ): Promise<{ sourceId: string; record: ReferenceTarget }[]> {
    const links = await this.prisma.contentReference.findMany({
      where: { projectId, sourceModel, field },
      distinct: ["sourceId", "target"],
      select: { sourceId: true, target: true },
      orderBy: [{ sourceId: "asc" }, { target: "asc" }],
    });
    const resolved = await resolveTargets(
      this.prisma,
      projectId,
      [...new Set(links.map(({ target }) => target))],
      this.nameVisibility(true),
    );
    return links.flatMap(({ sourceId, target }) => {
      const resolution = resolved.get(target);
      return resolution?.status === "resolved"
        ? [{ sourceId, record: resolution.target }]
        : [];
    });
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
      this.nameVisibility(true),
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
          field: shownReferenceField(ref.field),
          candidates: res.candidates.map(brief),
        });
      } else {
        report.unresolved.push({
          target: ref.target,
          field: shownReferenceField(ref.field),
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
            where: secretRowsWhere(includeSecretNames),
            select: { name: true },
          },
        },
      });
      if (!entity) throw new NotFoundException("Target not found");
      return [entity.name, ...entity.names.map((n) => n.name)];
    }
    if (model === "Quest" && !this.config.quests.enabled) {
      throw new NotFoundException("Target not found");
    }
    const name = await this.onlyNameOf(projectId, model, id);
    if (name === undefined) throw new NotFoundException("Target not found");
    return [name];
  }

  /** The name of a target that has just one. */
  private async onlyNameOf(
    projectId: string,
    model: Exclude<TargetModel, "Entity">,
    id: string,
  ): Promise<string | undefined> {
    const where = { id, projectId };
    const select = { name: true };
    switch (model) {
      case "LoreArticle":
        return (
          await this.prisma.loreArticle.findFirst({
            where,
            select: { title: true },
          })
        )?.title;
      case "TimelineEvent":
        return (await this.prisma.timelineEvent.findFirst({ where, select }))
          ?.name;
      case "Quest":
        return (await this.prisma.quest.findFirst({ where, select }))?.name;
    }
  }

  private async groupWithSnippets(
    refs: {
      sourceModel: string;
      sourceId: string;
      field: string;
      position: number;
      target: string;
      label: string | null;
      sectionId: string | null;
    }[],
    /**
     * The words of the sections a restricted reader may see, by id. A
     * reference in any other section is left out. Null for authors.
     */
    sections: ReadonlyMap<string, string> | null,
    /** Names each record as the reader knows it. */
    hidden: StoryCutoff | null = null,
  ): Promise<Backlink[]> {
    const sources = await this.loadSources(refs, hidden);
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
      const text =
        (sections && ref.sectionId !== null
          ? sections.get(ref.sectionId)
          : texts.get(key)!.get(ref.field)) ?? "";
      const at = parseReferences(text).findIndex(
        (r) => r.start === ref.position,
      );
      // Cut from the text without section markers, so neither the snippet nor
      // its length shows a restricted reader where a section is.
      const open = withoutMarkers(text);
      const span = at < 0 ? undefined : parseReferences(open)[at];
      if (span?.target !== ref.target) continue;
      const backlink = out.get(key) ?? { source, mentions: [] };
      backlink.mentions.push({
        field: shownReferenceField(ref.field),
        snippet: snippetAround(open, span),
      });
      out.set(key, backlink);
    }
    return [...out.values()].sort((a, b) =>
      a.source.title.localeCompare(b.source.title),
    );
  }

  /** The records by "Model:id", with what a link to each needs. */
  sourcesOf(
    records: readonly { model: string; id: string }[],
  ): Promise<Map<string, SourceInfo>> {
    return this.loadSources(
      records.map(({ model, id }) => ({ sourceModel: model, sourceId: id })),
    );
  }

  /**
   * Display and link data for the records the references were written in.
   * While quests are off, theirs are left out, and so are quests and
   * conversations from every list built from it. With `hidden`, each record
   * has the name, address, and number that the reader sees.
   */
  async loadSources(
    refs: readonly { sourceModel: string; sourceId: string }[],
    hidden: StoryCutoff | null = null,
  ): Promise<Map<string, SourceInfo>> {
    const shown = (model: SourceModel) =>
      this.config.quests.enabled ||
      (model !== "Quest" && model !== "Conversation");
    const ids = (model: SourceModel) => [
      ...new Set(
        refs
          .filter((r) => r.sourceModel === model && shown(model))
          .map((r) => r.sourceId),
      ),
    ];
    const out = new Map<string, SourceInfo>();
    const put = (info: SourceInfo) =>
      out.set(`${info.model}:${info.id}`, showAsOf(hidden, info));
    const base = {
      slug: null,
      entityType: null,
      itemTypeSlug: null,
      parent: null,
    };

    const [
      entities,
      lore,
      events,
      plotlines,
      points,
      works,
      chapters,
      scenes,
      quests,
      conversations,
    ] = await Promise.all([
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
          work: { select: { id: true, title: true, slug: true, format: true } },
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
              work: {
                select: { id: true, title: true, slug: true, format: true },
              },
            },
          },
        },
      }),
      this.prisma.quest.findMany({
        where: { id: { in: ids("Quest") } },
        select: { id: true, name: true, slug: true },
      }),
      this.prisma.conversation.findMany({
        where: { id: { in: ids("Conversation") } },
        select: { id: true, name: true, slug: true },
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
          format: c.work.format,
        },
      });
    }
    for (const s of scenes) {
      const work = s.chapter.work;
      put({
        ...base,
        model: "Scene",
        id: s.id,
        title: s.title ?? `Scene ${shownNumber(hidden, s)}`,
        parent: {
          model: "Work",
          id: work.id,
          title: work.title,
          slug: work.slug,
          format: work.format,
        },
      });
    }
    for (const q of quests)
      put({ ...base, model: "Quest", id: q.id, title: q.name, slug: q.slug });
    for (const c of conversations) {
      put({
        ...base,
        model: "Conversation",
        id: c.id,
        title: c.name,
        slug: c.slug,
      });
    }
    return out;
  }
}

/** The references a restricted reader reads, before hidden records are left out. */
function readableReferences(
  reader: Visibility,
): Prisma.ContentReferenceWhereInput {
  const open = {
    sectionId: null,
    ...(reader.audience === "player"
      ? PLAYER_REFERENCE_WHERE
      : PUBLIC_REFERENCE_WHERE),
  };
  // backlinks reads the words with a check of the grants as they are then.
  return reader.granted.size
    ? { OR: [open, { sectionId: { in: [...reader.granted] } }] }
    : open;
}

export function isTargetModel(value: string): value is TargetModel {
  return (TARGET_MODELS as string[]).includes(value);
}
