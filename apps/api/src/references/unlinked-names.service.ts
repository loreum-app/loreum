import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { referenceKey } from "@loreum/references";
import { MAX_NAME_CANDIDATES } from "@loreum/types";
import type {
  DismissUnlinkedNameResult,
  LinkUnlinkedNamesResult,
  ReferenceTarget,
  RefusedName,
  ShownUnlinkedPlaces,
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
import { EntitlementsService } from "../billing/entitlements.service";
import {
  MAX_LINKED_RECORDS,
  type DismissUnlinkedNameDto,
  type LinkUnlinkedNamesDto,
} from "./dto/unlinked-names.dto";
import {
  isSourceModel,
  readTextsOfSources,
  SOURCE_MODELS,
  type SourceModel,
  type SourceText,
  shownReferenceField,
  writeTextsOfSources,
} from "./reference-index";
import { ReferencesService } from "./references.service";
import { ScanTurns, Slices } from "./scan-turns";
import {
  nameHash,
  placeAddress,
  recordKey,
  sentenceOf,
  WorldNames,
  WorldReaders,
  type Candidate,
  type SearchedText,
  type Place,
  type Source,
} from "./unlinked-names";

type Db = Prisma.TransactionClient;

/** Records read from the database at a time. */
const PAGE = 100;
/** Places in one response, and records with places. */
const MAX_PLACES = 100;
const MAX_GROUPS = 500;
/** Records that an answer names for the next requests to link in. */
const MAX_LEFT = 1_000;

/** Who asks, and whether they still wait for the answer. */
export interface Asker {
  userId: string;
  signal?: AbortSignal;
}

/** Which places are asked for; both narrow the world. */
export interface PlacesOf {
  target?: UnlinkedRecordRef;
  sources?: Source[];
  /** Only places that several records may be meant by, with this name. */
  sharedName?: string;
  /** Only this one of the records' names. */
  name?: string;
}

/** A record that readers can't see, and an event they see that names it. */
export interface HiddenInEvent {
  event: ReferenceTarget;
  record: ReferenceTarget;
  /** Where its name is written; nowhere when the description only links to it. */
  inTitle?: true;
  inDescription?: true;
}

/** A place, with what the authors and the readers have to do with it. */
interface JudgedPlace extends Omit<Place, "candidates"> {
  source: Source;
  candidates: JudgedCandidate[];
  /** Candidates that were left out, which no author said no to. */
  moreCandidates: number;
}

interface JudgedCandidate extends Candidate {
  warning: UnlinkedNameWarning | null;
  dismissed: "place" | "name" | null;
}

const openCandidates = (place: JudgedPlace) =>
  place.candidates.filter(({ dismissed }) => !dismissed);

/** Whether an author has to choose which record is meant. */
const isShared = (place: JudgedPlace) =>
  openCandidates(place).length + place.moreCandidates > 1;

/** The names by which a place belongs to a group of records that share one. */
const hasSharedName = (place: JudgedPlace, name: string) =>
  isShared(place) &&
  openCandidates(place).some(
    ({ found }) => referenceKey(found.name) === referenceKey(name),
  );

/** The record that "link all" links a place to, if it takes the place. */
function sureCandidate(
  place: JudgedPlace,
  of: PlacesOf,
): JudgedCandidate | null {
  if (!place.sure || (!of.sharedName && isShared(place))) return null;
  const [candidate, ...others] = asked(place, of, false);
  return candidate &&
    !others.length &&
    candidate.link &&
    !candidate.warning &&
    !candidate.found.secret
    ? candidate
    : null;
}

/** What "link all" links in one record, or only the first in each text. */
function sureLinks(
  places: JudgedPlace[],
  names: WorldNames,
  of: PlacesOf,
  firstInEachText: boolean,
): PickedLink[] {
  const texts = new Set<SourceText>();
  return places.flatMap((place) => {
    const candidate = sureCandidate(place, of);
    if (!candidate) return [];
    if (firstInEachText) {
      if (texts.has(place.text)) return [];
      texts.add(place.text);
      if (names.isLinkedIn(place.text.text, candidate.target)) return [];
    }
    return [{ place, candidate }];
  });
}

/**
 * Names that are written without a link, for a world's authors. See
 * docs/superpowers/specs/2026-12-24-unlinked-names.md.
 */
@Injectable()
export class UnlinkedNamesService {
  private readonly logger = new Logger(UnlinkedNamesService.name);
  private readonly turns = new ScanTurns();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly ledger: AuditLedgerService,
    private readonly references: ReferencesService,
    private readonly imageUrls: EntityImageUrls,
    private readonly entitlements: EntitlementsService,
  ) {}

  async summary(
    projectId: string,
    asker: Asker,
  ): Promise<UnlinkedNamesSummary> {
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
        name: candidates[0]!.found.name,
      };
      group.places++;
      if (sureCandidate(place, {})) group.linkable++;
      group.records.add(recordKey(place.source));
      for (const { target } of candidates) {
        group.candidates.set(recordKey(target), target);
      }
      groups.set(key, group);
    };
    const refused = new Map<string, RefusedName>();
    const refusedAs = ({ target, name }: Candidate["found"]) => {
      const key = `${recordKey(target)}\n${referenceKey(name)}`;
      const listed = refused.get(key) ?? {
        target,
        name,
        never: false,
        places: 0,
      };
      refused.set(key, listed);
      return listed;
    };
    const world = await this.scan(projectId, {}, asker, (places) => {
      for (const place of places) {
        for (const { found, dismissed } of place.candidates) {
          if (dismissed) refusedAs(found).places++;
        }
        const open = openCandidates(place);
        if (isShared(place)) {
          count(shared, referenceKey(open[0]!.found.name), place, open);
        } else if (open.length) {
          count(named, recordKey(open[0]!.target), place, open);
        }
      }
    });
    // These are listed even when no text has them at present.
    for (const name of await world.slices.run(world.neverSuggested())) {
      refusedAs(name).never = true;
    }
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
      refused: [...refused.values()].sort(
        (a, b) =>
          a.name.localeCompare(b.name) ||
          a.target.name.localeCompare(b.target.name),
      ),
    });
  }

  /**
   * The records that readers can't see but an event they see names, in its
   * title or its description outside secret sections. A name without a link
   * counts only where it is sure to mean one record, so an everyday word that
   * is also a name needs a link. Quests need one too, because every quest is
   * hidden until it is shown to players. Null, without waiting, while other
   * searches take the turns.
   */
  async hiddenInEvents(
    projectId: string,
    { userId, signal }: Asker,
  ): Promise<HiddenInEvent[] | null> {
    if (!(await this.hasReaders(projectId))) return [];
    const turn = { person: userId, world: projectId, wholeWorld: true, signal };
    return this.turns.runNow(turn, async () => {
      const slices = new Slices(signal);
      const readers = await this.loadReaders(projectId);
      const { names, judge } = await this.loadWorld(
        this.prisma,
        projectId,
        readers,
        slices,
      );
      const found = new Map<string, HiddenInEvent>();
      const add = (
        event: ReferenceTarget,
        record: ReferenceTarget,
        where: Pick<HiddenInEvent, "inTitle" | "inDescription"> = {},
      ) => {
        const key = `${event.id} ${recordKey(record)}`;
        found.set(key, { event, record, ...found.get(key), ...where });
      };
      for await (const [source, stored] of this.texts(projectId, {
        models: ["TimelineEvent"],
      })) {
        const event = names.target(source);
        // Made since the names were read.
        if (!event) continue;
        const texts: SearchedText[] = [
          { field: "name", text: event.name, isPrivate: false, isTitle: true },
          ...stored.filter(({ sectionId }) => sectionId === undefined),
        ];
        const places = await slices.run(names.find(source, texts));
        const judged = judge(source, places, () => undefined);
        for (const place of await slices.run(judged)) {
          const [candidate] = openCandidates(place);
          if (!candidate || !place.sure || isShared(place)) continue;
          const { target } = candidate;
          if (target.model === "Quest" || !readers.seeOnly(source, target)) {
            continue;
          }
          add(
            event,
            target,
            place.text.isTitle ? { inTitle: true } : { inDescription: true },
          );
        }
      }
      for (const { sourceId, record } of await this.references.linkedFrom(
        projectId,
        "TimelineEvent",
        "description",
      )) {
        const source = { model: "TimelineEvent", id: sourceId };
        const event = names.target(source);
        if (event && readers.seeOnly(event, record)) {
          add(event, record);
        }
      }
      return [...found.values()];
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
    asker: Asker,
  ): Promise<UnlinkedNamePlaces> {
    const found: JudgedPlace[] = [];
    const byRecord: UnlinkedNamePlaces["byRecord"] = [];
    const all = { total: 0, linkable: 0, linkableFirsts: 0, dismissed: 0 };
    let records = 0;
    await this.scan(projectId, of, asker, (places, names) => {
      const isAsked = (dismissed: boolean) => (place: JudgedPlace) =>
        asked(place, of, dismissed).length > 0;
      const refused = places.filter(isAsked(true));
      const listed = options.dismissed
        ? refused
        : places.filter(isAsked(false));
      const counts = {
        total: listed.length,
        linkable: sureLinks(places, names, of, false).length,
        linkableFirsts: sureLinks(places, names, of, true).length,
        dismissed: refused.length,
      };
      all.total += counts.total;
      all.linkable += counts.linkable;
      all.linkableFirsts += counts.linkableFirsts;
      all.dismissed += counts.dismissed;
      if (listed.length) records++;
      const shown = listed.slice(0, MAX_PLACES - found.length);
      // A record that was asked for is counted even when it has none left.
      if (shown.length || of.sources) {
        byRecord.push({ ...places[0]!.source, ...counts });
      }
      for (const place of shown) {
        found.push({
          ...place,
          candidates: place.candidates.filter(
            (candidate) => !!candidate.dismissed === options.dismissed,
          ),
        });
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
            alike: place.alike,
            candidates: place.candidates.map(
              ({ link, found, ...candidate }) => ({
                ...candidate,
                name: found.name,
                link: link?.text ?? null,
              }),
            ),
            moreCandidates: options.dismissed ? 0 : place.moreCandidates,
          },
        ];
      }),
      records,
      ...all,
      byRecord,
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
    asker: Asker,
  ): Promise<LinkUnlinkedNamesResult> {
    const { places: chosen, all } = request;
    if (!chosen === !all) {
      throw new BadRequestException("Send either places or all.");
    }
    const plan = all
      ? await this.planAll(projectId, all, asker)
      : planChosen(chosen!, request.warningsSeen === true);
    if (!plan.sources.length) {
      return {
        linked: 0,
        gone: chosen?.length ?? 0,
        remaining: 0,
        left: [],
        changed: [],
        historyEntryId: null,
        places: null,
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
          this.loadWorld(tx, projectId, readers, new Slices()),
        );
        let linked = 0;
        const changed: Source[] = [];
        for (const source of plan.sources) {
          const links = await this.linkIn(
            projectId,
            source,
            world,
            plan,
            audit,
          );
          linked += links;
          if (links) changed.push(source);
        }
        return { linked, changed };
      },
      { lockRenames: true },
    );
    return {
      linked: result.linked,
      gone: chosen ? chosen.length - result.linked : 0,
      remaining: plan.remaining,
      left: plan.left,
      changed: result.changed,
      historyEntryId,
      places: await this.shownIn(
        projectId,
        result.changed,
        request.shown,
        asker,
      ),
    };
  }

  /**
   * What some records have of the list an author has open, after a change that
   * is already saved. So a failure to read it must not fail the request.
   */
  private async shownIn(
    projectId: string,
    sources: Source[],
    shown: ShownUnlinkedPlaces | undefined,
    asker: Asker,
  ): Promise<UnlinkedNamePlaces | null> {
    if (!shown || !sources.length) return null;
    const { target, sharedName, name, dismissed = false } = shown;
    try {
      return await this.places(
        projectId,
        { target, sharedName, name, sources },
        { dismissed },
        asker,
      );
    } catch (error) {
      if (!asker.signal?.aborted) {
        this.logger.warn(
          `The places after a saved change couldn't be read: ${String(error)}`,
        );
      }
      return null;
    }
  }

  async dismiss(
    projectId: string,
    { targets, place, name, dismissed, shown }: DismissUnlinkedNameDto,
    asker: Asker,
  ): Promise<DismissUnlinkedNameResult> {
    if (!place === !name) {
      throw new BadRequestException("Send either a place or a name.");
    }
    await this.entitlements.assertProjectWritable(this.prisma, projectId);
    const address = place ? placeAddress(place) : null;
    if (place && !address) throw new BadRequestException("Unknown place.");
    const sources = shown?.sources ?? [];
    if (!sources.every(isSource)) {
      throw new BadRequestException("Unknown kind of record.");
    }
    const hash = address?.hash ?? nameHash(name!);
    const rows = targets.map(({ model, id }) => ({
      projectId,
      targetModel: model,
      targetId: id,
      hash,
    }));
    if (!dismissed) {
      await this.prisma.unlinkedNameDismissal.deleteMany({
        where: { projectId, OR: rows },
      });
    } else {
      await this.assertInWorld(projectId, targets);
      await this.prisma.unlinkedNameDismissal.createMany({
        data: rows,
        skipDuplicates: true,
      });
    }
    return {
      places: await this.shownIn(projectId, sources, shown, asker),
    };
  }

  private async assertInWorld(
    projectId: string,
    targets: UnlinkedRecordRef[],
  ): Promise<void> {
    for (const model of new Set(targets.map((target) => target.model))) {
      const ids = new Set(
        targets.filter((target) => target.model === model).map(({ id }) => id),
      );
      const found =
        model === "Quest" && !this.config.quests.enabled
          ? []
          : await idsOf(this.prisma, model, {
              projectId,
              id: { in: [...ids] },
            });
      if (found.length < ids.size) {
        throw new NotFoundException("Record not found");
      }
    }
  }

  /** The records that hold places of a kind, up to what one action changes. */
  private async planAll(
    projectId: string,
    all: NonNullable<LinkUnlinkedNamesDto["all"]>,
    asker: Asker,
  ): Promise<LinkPlan> {
    const { target, sources, sharedName, firstInEachText } = all;
    if (!target && !sources) {
      throw new BadRequestException(
        "Say which record to link, or in which records' texts.",
      );
    }
    if (sharedName && !target) {
      throw new BadRequestException("Say which record the shared name means.");
    }
    if (sources && !sources.every(isSource)) {
      throw new BadRequestException("Unknown kind of record.");
    }
    const of: PlacesOf = { target, sources: sources as Source[], sharedName };
    const plan: LinkPlan = {
      sources: [],
      remaining: 0,
      left: [],
      wanted: () => target,
      pick: (places, names) =>
        sureLinks(places, names, of, firstInEachText === true),
    };
    await this.scan(projectId, of, asker, (places, names) => {
      const picked = plan.pick(places, names).length;
      if (!picked) return;
      const { source } = places[0]!;
      if (plan.sources.length < MAX_LINKED_RECORDS) plan.sources.push(source);
      else {
        plan.remaining += picked;
        if (plan.left.length < MAX_LEFT) plan.left.push(source);
      }
    });
    return { ...plan, sources: inLockOrder(plan.sources) };
  }

  /** Links the planned places of one record, and answers how many. */
  private linkIn(
    projectId: string,
    source: Source,
    { names, judge, slices }: World,
    plan: LinkPlan,
    audit: AuditContext,
  ): Promise<number> {
    const { model, id } = source;
    return this.ledger.transact(audit, async (tx, ledger) => {
      const before = await ledger.capture(projectId, model, id, "update");
      // Deleted meanwhile, or a record of another world.
      if (!before) return 0;
      const texts = (await readTextsOfSources(tx, model, [id])).get(id) ?? [];
      const places = await slices.run(
        judge(source, await slices.run(names.find(source, texts)), plan.wanted),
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
      await writeTextsOfSources(tx, model, new Map([[id, values]]));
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
    { userId, signal }: Asker,
    visit: (places: JudgedPlace[], names: WorldNames) => void,
  ): Promise<World> {
    const turn = {
      person: userId,
      world: projectId,
      wholeWorld: !of.sources,
      signal,
    };
    return this.turns.run(turn, async () => {
      const slices = new Slices(signal);
      const world = await this.loadWorld(
        this.prisma,
        projectId,
        await this.loadReaders(projectId),
        slices,
      );
      const { names, judge } = world;
      if (of.target && !names.target(of.target)) {
        throw new NotFoundException("Record not found");
      }
      const wanted = of.target ? names.finderOf(of.target) : null;
      const isNamedIn = async (texts: SourceText[]) => {
        if (!wanted) return true;
        for (const { text } of texts) {
          if (text && (await slices.run(wanted.search(text))).length) {
            return true;
          }
        }
        return false;
      };
      for await (const [source, texts] of this.texts(projectId, {
        only: of.sources,
      })) {
        if (!(await isNamedIn(texts))) continue;
        const places = await slices.run(names.find(source, texts));
        if (places.length) {
          const judged = judge(source, places, () => of.target);
          visit(await slices.run(judged), names);
        }
      }
      return world;
    });
  }

  /** The texts of every record of some kinds in a world, or of those given. */
  private async *texts(
    projectId: string,
    {
      only,
      models: kinds = SOURCE_MODELS,
    }: { only?: Source[]; models?: readonly SourceModel[] },
  ): AsyncGenerator<[Source, SourceText[]]> {
    const models = kinds.filter(
      (model) =>
        (!only || only.some((source) => source.model === model)) &&
        (this.config.quests.enabled ||
          (model !== "Quest" && model !== "Conversation")),
    );
    for (const model of models) {
      const given = only
        ?.filter((source) => source.model === model)
        .map(({ id }) => id);
      for (let after = ""; ;) {
        const ids = await idsOf(this.prisma, model, {
          projectId,
          id: { gt: after, in: given },
        });
        if (!ids.length) break;
        for (const [id, texts] of await readTextsOfSources(
          this.prisma,
          model,
          ids,
        )) {
          yield [{ model, id }, texts];
        }
        if (ids.length < PAGE) break;
        after = ids.at(-1)!;
      }
    }
  }

  /** The world's names, and how its places are judged. */
  private async loadWorld(
    db: Db,
    projectId: string,
    readers: WorldReaders,
    slices: Slices,
  ): Promise<World> {
    const [names, rows] = await Promise.all([
      WorldNames.load(db, projectId, slices, {
        includeQuests: this.config.quests.enabled,
      }),
      db.unlinkedNameDismissal.findMany({ where: { projectId } }),
    ]);
    /** The records that were refused, by the hash of the place or the name. */
    const refused = new Map<string, Set<string>>();
    for (const { targetModel, targetId, hash } of rows) {
      const records = refused.get(hash) ?? new Set();
      const record = recordKey({ model: targetModel, id: targetId });
      refused.set(hash, records.add(record));
    }
    const refusedNames = new Map<Candidate["found"], Set<string> | undefined>();
    const refusal = (place: Place, { found }: Candidate) => {
      if (!refused.size) return null;
      if (!refusedNames.has(found)) {
        refusedNames.set(found, refused.get(nameHash(found.name)));
      }
      if (refusedNames.get(found)?.has(found.id)) return "name";
      return refused.get(place.hash)?.has(found.id) ? "place" : null;
    };
    const judgePlace = (
      source: Source,
      place: Place,
      wanted: string | null,
    ): JudgedPlace => {
      const candidates: JudgedCandidate[] = [];
      const room = {
        open: MAX_NAME_CANDIDATES,
        dismissed: MAX_NAME_CANDIDATES,
      };
      const kindOf = (candidate: Candidate) =>
        refusal(place, candidate) ? "dismissed" : "open";
      // The record asked about has one of the seats, wherever it comes.
      const asked =
        wanted && place.candidates.find(({ found }) => found.id === wanted);
      if (asked) room[kindOf(asked)]--;
      let moreCandidates = 0;
      for (const candidate of place.candidates) {
        const dismissed = refusal(place, candidate);
        const kind = dismissed ? "dismissed" : "open";
        if (candidate === asked || room[kind] > 0) {
          if (candidate !== asked) room[kind]--;
          candidates.push({
            ...candidate,
            ...readers.judge(source, place.text, candidate),
            dismissed,
          });
        } else if (!dismissed) moreCandidates++;
      }
      return { ...place, source, candidates, moreCandidates };
    };
    const judge: World["judge"] = function* (source, places, wantedAt) {
      const judged: JudgedPlace[] = [];
      for (const place of places) {
        const wanted = wantedAt(place);
        judged.push(
          judgePlace(source, place, wanted ? recordKey(wanted) : null),
        );
        if (judged.length % 50 === 0) yield;
      }
      return judged;
    };
    const neverSuggested: World["neverSuggested"] = function* () {
      const never: Candidate["found"][] = [];
      const records = new Set([...refused.values()].flatMap((ids) => [...ids]));
      let hashed = 0;
      for (const record of records) {
        for (const name of names.namesOf(record)) {
          if (refused.get(nameHash(name.name))?.has(record)) never.push(name);
          if (++hashed % 500 === 0) yield;
        }
      }
      return never;
    };
    return { names, slices, judge, neverSuggested };
  }

  /** Whether anyone besides its authors reads the world. */
  private async hasReaders(projectId: string): Promise<boolean> {
    const readers = await this.prisma.project.count({
      where: {
        id: projectId,
        OR: [
          { visibility: { not: "PRIVATE" } },
          { members: { some: { role: "PLAYER", status: "ACTIVE" } } },
        ],
      },
    });
    return readers > 0;
  }

  private async loadReaders(projectId: string): Promise<WorldReaders> {
    const { playersSeeStoryboard, visibility } =
      await this.prisma.project.findUniqueOrThrow({
        where: { id: projectId },
        select: { playersSeeStoryboard: true, visibility: true },
      });
    const [publicReader, player, grants, played, published] = await Promise.all(
      [
        Visibility.load(this.prisma, projectId, { audience: "public" }),
        Visibility.load(this.prisma, projectId, {
          audience: "player",
          storyboard: playersSeeStoryboard,
        }),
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
      visibility === "PRIVATE",
    );
  }
}

interface World {
  names: WorldNames;
  slices: Slices;
  /** `wanted` names the record that a place must offer, if it may mean it. */
  judge: (
    source: Source,
    places: Place[],
    wanted: (place: Place) => UnlinkedRecordRef | undefined,
  ) => Generator<void, JudgedPlace[]>;
  /**
   * The names that authors refused everywhere. Only hashes are stored, so the
   * names of the records that have a refusal are hashed and compared.
   */
  neverSuggested: () => Generator<void, Candidate["found"][]>;
}

interface PickedLink {
  place: JudgedPlace;
  candidate: JudgedCandidate;
}

interface LinkPlan {
  /** In the order they are locked in. */
  sources: Source[];
  /** The places left for other requests, and the first records they are in. */
  remaining: number;
  left: Source[];
  wanted: (place: Place) => UnlinkedRecordRef | undefined;
  /** The places of one record to link, and the record each one names. */
  pick: (places: JudgedPlace[], names: WorldNames) => PickedLink[];
}

const isSource = (source: { model: string; id: string }): source is Source =>
  isSourceModel(source.model);

/** The candidates of a place that a question is about. */
function asked(
  place: JudgedPlace,
  { target, sharedName, name }: PlacesOf,
  dismissed: boolean,
): JudgedCandidate[] {
  if (sharedName && !hasSharedName(place, sharedName)) return [];
  return place.candidates.filter(
    (candidate) =>
      !!candidate.dismissed === dismissed &&
      (!name || referenceKey(candidate.found.name) === referenceKey(name)) &&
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
  if (sources.size > MAX_LINKED_RECORDS) {
    throw new BadRequestException(
      `Choose places in at most ${MAX_LINKED_RECORDS} records at a time.`,
    );
  }
  return {
    sources: inLockOrder([...sources.values()]),
    remaining: 0,
    left: [],
    wanted: ({ id }) => targets.get(id),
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
            "Some of these links could give away a secret. Read the warnings, then link them one by one.",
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

/** The ids of a model's records, in order, up to a page of them. */
async function idsOf(
  db: Db,
  model: SourceModel,
  where: { projectId: string; id: { gt?: string; in?: string[] } },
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
