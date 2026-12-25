import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { referenceKey } from "@loreum/references";
import type {
  LinkUnlinkedNamesResult,
  ReferenceTarget,
  UnlinkedNamePlace,
  UnlinkedNamePlaces,
  UnlinkedNamesSummary,
  UnlinkedNameWarning,
  UnlinkedRecordRef,
} from "@loreum/types";
import type { Prisma } from "../../generated/prisma/client";
import {
  AuditLedgerService,
  compareLockOrder,
} from "../audit/audit-ledger.service";
import type { AuditContext } from "../audit/audit.types";
import { AppConfig } from "../config/app.config";
import { EntityImageUrls } from "../images/entity-image-urls";
import { PrismaService } from "../prisma/prisma.service";
import { Visibility } from "../world-access/visibility";
import type {
  DismissUnlinkedNameDto,
  LinkUnlinkedNamesDto,
} from "./dto/unlinked-names.dto";
import {
  isSourceModel,
  readTextsOfSources,
  SOURCE_MODELS,
  type SourceModel,
  type SourceText,
  shownReferenceField,
  writeSourceTexts,
} from "./reference-index";
import { ReferencesService } from "./references.service";
import { ScanTurns } from "./scan-turns";
import {
  nameHash,
  placeAddress,
  recordKey,
  sentenceOf,
  WorldNames,
  WorldReaders,
  type Candidate,
  type Place,
  type Source,
} from "./unlinked-names";

type Db = Prisma.TransactionClient;

/** Records read from the database at a time. */
const PAGE = 100;
/** How long a scan may keep other requests waiting, about. */
const SLICE_MS = 15;
/** Places in one response, and records with places. */
const MAX_PLACES = 100;
const MAX_GROUPS = 500;
/**
 * Records that one action changes, so that it and its undo stay well within
 * the time a transaction has.
 */
export const MAX_LINKED_RECORDS = 100;

/** Which places are asked for; both narrow the world. */
export interface PlacesOf {
  target?: UnlinkedRecordRef;
  source?: Source;
  /** Only places that several records may be meant by, with this name. */
  sharedName?: string;
}

/** A place, with what the authors and the readers have to do with it. */
interface JudgedPlace extends Place {
  source: Source;
  candidates: JudgedCandidate[];
}

interface JudgedCandidate extends Candidate {
  warning: UnlinkedNameWarning | null;
  dismissed: "place" | "name" | null;
}

/** What "link all" takes when one record is meant. */
const isLinkable = (place: JudgedPlace, candidate: JudgedCandidate) =>
  place.sure && !!candidate.link && !candidate.warning;

const openCandidates = (place: JudgedPlace) =>
  place.candidates.filter(({ dismissed }) => !dismissed);

/** The names by which a place belongs to a group of records that share one. */
const hasSharedName = (place: JudgedPlace, name: string) =>
  openCandidates(place).length > 1 &&
  openCandidates(place).some(
    (candidate) => referenceKey(candidate.name) === referenceKey(name),
  );

/**
 * Names that are written without a link, for a world's authors. See
 * docs/superpowers/specs/2026-12-24-unlinked-names.md.
 */
@Injectable()
export class UnlinkedNamesService {
  private readonly turns = new ScanTurns();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly ledger: AuditLedgerService,
    private readonly references: ReferencesService,
    private readonly imageUrls: EntityImageUrls,
  ) {}

  async summary(projectId: string): Promise<UnlinkedNamesSummary> {
    interface Group {
      places: number;
      linkable: number;
      records: Set<string>;
      candidates: Map<string, ReferenceTarget>;
      name: string;
    }
    const named = new Map<string, Group>();
    const shared = new Map<string, Group>();
    const count = (
      groups: Map<string, Group>,
      key: string,
      place: JudgedPlace,
      candidates: JudgedCandidate[],
    ) => {
      const group = groups.get(key) ?? {
        places: 0,
        linkable: 0,
        records: new Set(),
        candidates: new Map(),
        name: candidates[0]!.name,
      };
      group.places++;
      if (candidates.length === 1 && isLinkable(place, candidates[0]!)) {
        group.linkable++;
      }
      group.records.add(recordKey(place.source));
      for (const { target } of candidates) {
        group.candidates.set(recordKey(target), target);
      }
      groups.set(key, group);
    };
    await this.scan(projectId, {}, (places) => {
      for (const place of places) {
        const open = openCandidates(place);
        if (open.length === 1) {
          count(named, recordKey(open[0]!.target), place, open);
        } else if (open.length > 1) {
          count(shared, referenceKey(open[0]!.name), place, open);
        }
      }
    });
    const mostFirst = (groups: Map<string, Group>) =>
      [...groups.values()]
        .sort((a, b) => b.places - a.places || a.name.localeCompare(b.name))
        .slice(0, MAX_GROUPS)
        .map(({ records, candidates, ...group }) => ({
          ...group,
          records: records.size,
          candidates: [...candidates.values()],
        }));
    return this.imageUrls.resolve({
      named: mostFirst(named).map(
        ({ candidates, places, records, linkable }) => ({
          target: candidates[0]!,
          places,
          records,
          linkable,
        }),
      ),
      shared: mostFirst(shared),
      total: named.size + shared.size,
    });
  }

  /**
   * The places of one record's names, in one record's texts, or of a shared
   * name. With `dismissed`, those an author said no to.
   */
  async places(
    projectId: string,
    of: PlacesOf,
    options: { dismissed: boolean },
  ): Promise<UnlinkedNamePlaces> {
    const found: JudgedPlace[] = [];
    const records = new Set<string>();
    let total = 0;
    let linkable = 0;
    let dismissed = 0;
    await this.scan(projectId, of, (places) => {
      for (const place of places) {
        const refused = asked(place, of, true);
        if (refused.length) dismissed++;
        const open = asked(place, of, false);
        if (
          open.length === 1 &&
          (of.sharedName || openCandidates(place).length === 1) &&
          isLinkable(place, open[0]!)
        ) {
          linkable++;
        }
        if (!(options.dismissed ? refused : open).length) continue;
        total++;
        records.add(recordKey(place.source));
        if (found.length < MAX_PLACES) {
          found.push({
            ...place,
            candidates: place.candidates.filter(
              (candidate) => !!candidate.dismissed === options.dismissed,
            ),
          });
        }
      }
    });
    const sources = await this.references.loadSources(
      found.map(({ source }) => ({
        sourceModel: source.model,
        sourceId: source.id,
      })),
    );
    return this.imageUrls.resolve({
      places: found.flatMap((place): UnlinkedNamePlace[] => {
        const source = sources.get(recordKey(place.source));
        if (!source) return [];
        return [
          {
            id: place.id,
            source,
            field: shownReferenceField(place.text.field),
            inSection: place.text.sectionId !== undefined,
            ...sentenceOf(place),
            sure: place.sure,
            candidates: place.candidates.map(({ link, ...candidate }) => ({
              ...candidate,
              link: link?.text ?? null,
            })),
          },
        ];
      }),
      total,
      records: records.size,
      linkable,
      dismissed,
    });
  }

  /**
   * Links chosen places, or all of a kind, as one operation of the history.
   * Each place is found again in the locked text, so nothing is written over
   * words that changed since the author looked.
   */
  async link(
    projectId: string,
    request: LinkUnlinkedNamesDto,
    audit: AuditContext,
  ): Promise<LinkUnlinkedNamesResult> {
    const { places: chosen, all } = request;
    if (!chosen === !all) {
      throw new BadRequestException("Send either places or all.");
    }
    const plan = all
      ? await this.planAll(projectId, all)
      : planChosen(chosen!, request.warningsSeen === true);
    if (!plan.sources.length) {
      return {
        linked: 0,
        gone: chosen?.length ?? 0,
        remaining: 0,
        historyEntryId: null,
      };
    }
    const readers = await this.loadReaders(projectId);
    const { result, historyEntryId } = await this.ledger.batch(
      projectId,
      audit,
      async () => {
        // Under the rename lock, so no link is written with a name that a
        // rename has just replaced.
        const world = await this.ledger.transact(audit, (tx) =>
          this.loadWorld(tx, projectId, readers),
        );
        let linked = 0;
        for (const source of plan.sources) {
          linked += await this.linkIn(projectId, source, world, plan, audit);
        }
        return linked;
      },
      { lockRenames: true },
    );
    return {
      linked: result,
      gone: chosen ? chosen.length - result : 0,
      remaining: plan.remaining,
      historyEntryId,
    };
  }

  async dismiss(
    projectId: string,
    { targets, place, name, dismissed }: DismissUnlinkedNameDto,
  ): Promise<void> {
    if (!place === !name) {
      throw new BadRequestException("Send either a place or a name.");
    }
    const address = place ? placeAddress(place) : null;
    if (place && !address) throw new BadRequestException("Unknown place.");
    const hash = address?.hash ?? nameHash(name!);
    const rows = targets.map(({ model, id }) => ({
      projectId,
      targetModel: model,
      targetId: id,
      hash,
    }));
    if (!dismissed) {
      await this.prisma.unlinkedNameDismissal.deleteMany({
        where: { OR: rows },
      });
      return;
    }
    const names = await WorldNames.load(this.prisma, projectId, {
      includeQuests: this.config.quests.enabled,
    });
    if (!targets.every((target) => names.target(target))) {
      throw new NotFoundException("Record not found");
    }
    await this.prisma.unlinkedNameDismissal.createMany({
      data: rows,
      skipDuplicates: true,
    });
  }

  /** The records that hold places of a kind, up to what one action changes. */
  private async planAll(
    projectId: string,
    all: NonNullable<LinkUnlinkedNamesDto["all"]>,
  ): Promise<LinkPlan> {
    const { target, source, sharedName, firstInEachText } = all;
    if (!target && !source) {
      throw new BadRequestException(
        "Say which record to link, or in which record's texts.",
      );
    }
    if (sharedName && !target) {
      throw new BadRequestException("Say which record the shared name means.");
    }
    if (source && !isSourceModel(source.model)) {
      throw new BadRequestException("Unknown kind of record.");
    }
    const of: PlacesOf = { target, source: source as Source, sharedName };
    const pick: LinkPlan["pick"] = (places, world) => {
      const texts = new Set<SourceText>();
      return places.flatMap((place) => {
        const [candidate] = asked(place, of, false);
        if (!candidate || !isLinkable(place, candidate)) return [];
        if (!sharedName && openCandidates(place).length > 1) return [];
        if (firstInEachText) {
          if (texts.has(place.text)) return [];
          texts.add(place.text);
          if (world.isLinkedIn(place.text.text, candidate.target)) return [];
        }
        return [{ place, candidate }];
      });
    };
    const sources: Source[] = [];
    let remaining = 0;
    await this.scan(projectId, of, (places, names) => {
      const picked = pick(places, names).length;
      if (!picked) return;
      if (sources.length < MAX_LINKED_RECORDS) sources.push(places[0]!.source);
      else remaining += picked;
    });
    return { sources: inLockOrder(sources), remaining, pick };
  }

  /** Links the planned places of one record, and answers how many. */
  private linkIn(
    projectId: string,
    source: Source,
    { names, judge }: World,
    plan: LinkPlan,
    audit: AuditContext,
  ): Promise<number> {
    const { model, id } = source;
    return this.ledger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(projectId, model, id, "update");
      // Deleted meanwhile, or a record of another world.
      if (!before) return 0;
      const texts = (await readTextsOfSources(tx, model, [id])).get(id) ?? [];
      const places = judge(
        source,
        names.identify(source, names.find(source, texts)),
      );
      const picked = plan.pick(places, names);
      if (!picked.length) return 0;
      const values: Record<string, string> = {};
      // From the end, so the places before keep their positions.
      for (const { place, candidate } of picked.reverse()) {
        const { field, text } = place.text;
        const written = values[field] ?? text;
        values[field] =
          written.slice(0, place.start) +
          candidate.link!.text +
          written.slice(place.end);
      }
      await writeSourceTexts(tx, model, id, values);
      await ledger.record({
        projectId,
        operation: "UPDATE",
        model,
        targetId: id,
        before,
      });
      return picked.length;
    });
  }

  /**
   * Reads the texts asked for and hands over each record's places. It lets
   * other requests run in between, and only a few scans run at once.
   */
  private scan(
    projectId: string,
    of: PlacesOf,
    visit: (places: JudgedPlace[], names: WorldNames) => void,
  ): Promise<void> {
    return this.turns.run(async () => {
      const { names, judge } = await this.loadWorld(
        this.prisma,
        projectId,
        await this.loadReaders(projectId),
      );
      if (of.target && !names.target(of.target)) {
        throw new NotFoundException("Record not found");
      }
      const wanted = of.target ? names.finderOf(of.target) : null;
      let sliceStart = Date.now();
      for await (const [source, texts] of this.texts(projectId, of.source)) {
        if (
          !wanted ||
          texts.some(({ text }) => text && wanted.find(text).length)
        ) {
          const found = names.find(source, texts);
          if (found.length) {
            visit(judge(source, names.identify(source, found)), names);
          }
        }
        if (Date.now() - sliceStart > SLICE_MS) {
          await new Promise(setImmediate);
          sliceStart = Date.now();
        }
      }
    });
  }

  /** The texts of every record of a world, or of the one given. */
  private async *texts(
    projectId: string,
    only?: Source,
  ): AsyncGenerator<[Source, SourceText[]]> {
    const models = SOURCE_MODELS.filter(
      (model) =>
        (!only || only.model === model) &&
        (this.config.quests.enabled ||
          (model !== "Quest" && model !== "Conversation")),
    );
    for (const model of models) {
      for (let after = ""; ;) {
        const ids = await idsAfter(this.prisma, model, {
          projectId,
          id: only ? only.id : { gt: after },
        });
        if (!ids.length) break;
        for (const [id, texts] of await readTextsOfSources(
          this.prisma,
          model,
          ids,
        )) {
          yield [{ model, id }, texts];
        }
        if (only || ids.length < PAGE) break;
        after = ids.at(-1)!;
      }
    }
  }

  /** The world's names, and how its places are judged. */
  private async loadWorld(
    db: Db,
    projectId: string,
    readers: WorldReaders,
  ): Promise<World> {
    const [names, rows] = await Promise.all([
      WorldNames.load(db, projectId, {
        includeQuests: this.config.quests.enabled,
      }),
      db.unlinkedNameDismissal.findMany({ where: { projectId } }),
    ]);
    const refused = new Set(
      rows.map((row) => `${row.targetModel}:${row.targetId}:${row.hash}`),
    );
    const dismissedBy = (place: Place, { target, name }: Candidate) => {
      if (!refused.size) return null;
      const key = recordKey(target);
      if (refused.has(`${key}:${nameHash(name)}`)) return "name";
      return refused.has(`${key}:${place.hash}`) ? "place" : null;
    };
    return {
      names,
      judge: (source, places) =>
        places.map((place) => ({
          ...place,
          source,
          candidates: place.candidates.map((candidate) => ({
            ...candidate,
            warning: readers.warningFor(source, place.text, candidate),
            dismissed: dismissedBy(place, candidate),
          })),
        })),
    };
  }

  private async loadReaders(projectId: string): Promise<WorldReaders> {
    const [publicReader, player, grants, played, published] = await Promise.all(
      [
        Visibility.load(this.prisma, projectId, { audience: "public" }),
        Visibility.load(this.prisma, projectId, { audience: "player" }),
        // Prepared grants count: they show the text later.
        this.prisma.knowledgeGrant.findMany({
          where: { projectId },
          select: {
            entityId: true,
            loreArticleId: true,
            timelineEventId: true,
            questId: true,
            sectionId: true,
          },
        }),
        this.prisma.characterAssignment.findMany({
          where: { projectId },
          select: { entityId: true },
        }),
        this.prisma.scene.findMany({
          where: { projectId, chapter: { work: { publishManuscript: true } } },
          select: { id: true },
        }),
      ],
    );
    const shown = grants.flatMap((grant) =>
      Object.values(grant).filter((id): id is string => id !== null),
    );
    return new WorldReaders(
      publicReader,
      player,
      new Set(shown),
      new Set(played.map(({ entityId }) => entityId)),
      new Set(published.map(({ id }) => id)),
    );
  }
}

interface World {
  names: WorldNames;
  judge: (source: Source, places: Place[]) => JudgedPlace[];
}

interface LinkPlan {
  /** In the order they are locked in. */
  sources: Source[];
  remaining: number;
  /** The places of one record to link, and the record each one names. */
  pick: (
    places: JudgedPlace[],
    names: WorldNames,
  ) => { place: JudgedPlace; candidate: JudgedCandidate }[];
}

/** The candidates of a place that a question is about. */
function asked(
  place: JudgedPlace,
  { target, sharedName }: PlacesOf,
  dismissed: boolean,
): JudgedCandidate[] {
  if (sharedName && !hasSharedName(place, sharedName)) return [];
  return place.candidates.filter(
    (candidate) =>
      !!candidate.dismissed === dismissed &&
      (!target || recordKey(candidate.target) === recordKey(target)),
  );
}

function planChosen(
  chosen: NonNullable<LinkUnlinkedNamesDto["places"]>,
  warningsSeen: boolean,
): LinkPlan {
  const targets = new Map(chosen.map(({ id, target }) => [id, target]));
  const sources = new Map<string, Source>();
  for (const id of targets.keys()) {
    const address = placeAddress(id);
    if (!address || !isSourceModel(address.source.model)) {
      throw new BadRequestException("Unknown place.");
    }
    sources.set(recordKey(address.source), address.source);
  }
  return {
    sources: inLockOrder([...sources.values()]),
    remaining: 0,
    pick: (places) =>
      places.flatMap((place) => {
        const target = targets.get(place.id);
        const candidate =
          target &&
          place.candidates.find(
            (other) => recordKey(other.target) === recordKey(target),
          );
        if (!candidate?.link) return [];
        if (candidate.warning && !warningsSeen) {
          throw new ConflictException(
            "Some of these links would tell readers something that is hidden from them. Look at the warnings, then link them one by one.",
          );
        }
        return [{ place, candidate }];
      }),
  };
}

const inLockOrder = (sources: Source[]) =>
  sources.sort((a, b) =>
    compareLockOrder(
      { targetModel: a.model, targetId: a.id },
      { targetModel: b.model, targetId: b.id },
    ),
  );

async function idsAfter(
  db: Db,
  model: SourceModel,
  where: { projectId: string; id: string | { gt: string } },
): Promise<string[]> {
  const table = {
    Entity: db.entity,
    LoreArticle: db.loreArticle,
    TimelineEvent: db.timelineEvent,
    Plotline: db.plotline,
    PlotPoint: db.plotPoint,
    Work: db.work,
    Chapter: db.chapter,
    Scene: db.scene,
    Quest: db.quest,
    Conversation: db.conversation,
  }[model] as unknown as {
    findMany(args: object): Promise<{ id: string }[]>;
  };
  const rows = await table.findMany({
    where,
    select: { id: true },
    orderBy: { id: "asc" },
    take: PAGE,
  });
  return rows.map(({ id }) => id);
}
