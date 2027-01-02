import { randomUUID } from "crypto";
import { STATUS_CODES, type IncomingMessage, type Server } from "http";
import type { Duplex } from "stream";
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { WebSocketServer } from "ws";
import { COLLAB_CLOSE, COLLAB_PATH } from "@loreum/types";
import {
  clientNetwork,
  compileProxyTrust,
  resolveClientIp,
  type ProxyTrust,
} from "../common/client-ip";
import { AppConfig } from "../config/app.config";
import { AbuseMonitor } from "../observability/abuse-monitor";
import { readLiveSlot } from "../queue/live-slot";
import { RedisThrottlerStorage } from "../throttle/redis-throttler-storage";
import type { AccessAnnouncement } from "./access-changes";
import { CollabAccess, type CollabGrant } from "./collab-access";
import { CollabBus } from "./collab-bus";
import { CollabLimits } from "./collab-limits";
import { CollabRooms, type RoomKeeper } from "./collab-rooms";
import { CollabSocket, type Seat } from "./collab-socket";
import { CollabTickets } from "./collab-tickets.service";
import { PageUpdates } from "./page-updates";
import { isPageRoom, JoinRefused, type PageRoom, type Room } from "./room";

/**
 * - open: accepts sockets.
 * - draining: the slot is no longer live; accepts sockets until the drain
 *   time is over, because the deploy may still turn back.
 * - closed: the slot is idle; accepts none.
 * - stopped: the process is shutting down.
 */
export type CollabState = "open" | "draining" | "closed" | "stopped";

export interface CollabHealth {
  state: CollabState;
  /** Rooms in memory. */
  rooms: number;
  sockets: number;
}

/**
 * The co-editing socket at /v1/collab: accepts upgrades on the API's own HTTP
 * server, decides who joins which room, closes the sockets of people who lost
 * access, and moves everyone off this process when its slot stops being live
 * or it shuts down. Does nothing while CO_EDITING_ENABLED is off.
 */
@Injectable()
export class CollabGateway
  implements OnApplicationBootstrap, OnModuleDestroy, RoomKeeper
{
  private readonly logger = new Logger("Collab");
  private readonly sockets = new Set<CollabSocket>();
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly wss: WebSocketServer;
  private readonly trust: ProxyTrust;
  private state: CollabState = "closed";
  private drainTimer: NodeJS.Timeout | null = null;
  private slotReadFailed = false;
  private stopping: Promise<void> | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly http: HttpAdapterHost,
    private readonly rooms: CollabRooms,
    private readonly access: CollabAccess,
    private readonly tickets: CollabTickets,
    private readonly bus: CollabBus,
    private readonly throttle: RedisThrottlerStorage,
    private readonly abuse: AbuseMonitor,
    private readonly limits: CollabLimits,
    private readonly pages: PageUpdates,
  ) {
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: limits.messageBytes,
      // The gateway keeps its own set of sockets.
      clientTracking: false,
    });
    this.trust = compileProxyTrust(config.trustedProxies);
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.coEditing.enabled) return;
    const { limits } = this;
    this.rooms.keepWith(this);
    this.bus.subscribe("access-changed", (change) => {
      void this.accessChanged(change);
      // What a player may read can change with the members of a world. A
      // change of one person's sessions changes nothing for the others.
      if ("projectId" in change) this.pages.worldChanged(change.projectId);
      else if ("ownerId" in change) this.pages.worldChanged(null);
    });
    this.bus.subscribeRecords((change) => {
      void this.rooms.refreshRecords(change);
      this.pages.worldChanged(
        change.projectId,
        change.textsOnly && change.records,
      );
    });
    this.bus.onReconnect(() => {
      void this.accessChanged("missed");
      void this.rooms.refreshAll();
      this.pages.worldChanged(null);
    });
    await this.followSlot();
    this.every(limits.heartbeatMs, () => {
      for (const socket of this.sockets) socket.heartbeat();
    });
    this.every(limits.accessCheckMs, () => this.checkAccess(() => true));
    this.every(limits.saveRetryMs, () => this.rooms.retryFailedSaves());
    this.every(limits.refreshMs, () => this.rooms.refreshAll());
    if (this.config.deploymentSlot) {
      this.every(limits.slotPollMs, () => this.followSlot());
    }
    this.listen(this.http.httpAdapter.getHttpServer() as Server);
  }

  /** The state for /v1/health; undefined while co-editing is off. */
  health(): CollabHealth | undefined {
    if (!this.config.coEditing.enabled) return undefined;
    return {
      state: this.state,
      rooms: this.rooms.size,
      sockets: this.sockets.size,
    };
  }

  /**
   * Whether this process takes sockets. An idle slot looks at the live-slot
   * file again first, so that it takes them as soon as traffic reaches it.
   */
  async accepts(): Promise<boolean> {
    if (this.state === "closed") await this.followSlot();
    return this.accepting;
  }

  private get accepting(): boolean {
    return this.state === "open" || this.state === "draining";
  }

  /**
   * Stores the open texts and closes every socket. Called first at shutdown,
   * while the database is still connected, and takes at most
   * CollabLimits.shutdownMs.
   */
  stop(): Promise<void> {
    this.stopping ??= this.shutDown();
    return this.stopping;
  }

  // For tests, which close the application without shutDown.
  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  // -------------------------------------------------------------------------
  // Opening sockets
  // -------------------------------------------------------------------------

  private listen(server: Server): void {
    // With a listener, Node hands it every request that asks for an upgrade,
    // on any path. Those for other paths get 404: nothing else here upgrades.
    server.on("upgrade", (req, socket, head) => {
      socket.on("error", () => socket.destroy());
      this.upgrade(req, socket, head).catch((error: Error) => {
        this.logger.error(`Could not open a socket: ${error.message}`);
        refuse(socket, 500);
      });
    });
  }

  private async upgrade(
    req: IncomingMessage,
    connection: Duplex,
    head: Buffer,
  ): Promise<void> {
    if (!isCollabRequest(req)) return refuse(connection, 404);
    // Browsers always send the page's origin with a WebSocket handshake, and
    // CORS doesn't apply to it, so this keeps other sites out.
    if (req.headers.origin !== this.config.api.corsOrigin) {
      return refuse(connection, 403);
    }
    if (!(await this.accepts())) return refuse(connection, 503);
    const ip = resolveClientIp(req, this.trust);
    const address = ip ? clientNetwork(ip) : "unknown";
    if (!(await this.mayConnect(address))) {
      void this.abuse.record("socket_refused", address);
      return refuse(connection, 429);
    }
    if (!this.hasRoomFor(address)) {
      void this.abuse.record("socket_refused", address);
      return refuse(connection, 503);
    }
    // The state may have changed during the wait above.
    if (!this.accepting) return refuse(connection, 503);
    this.wss.handleUpgrade(req, connection, head, (ws) => {
      const socket = new CollabSocket(ws, address, this.limits, {
        closed: () => this.sockets.delete(socket),
        limitReached: (_socket, what) => {
          this.logger.warn(`Closed the socket of ${address}: ${what}`);
          void this.abuse.record("socket_refused", address);
        },
      });
      this.closeOldestUnauthenticated();
      this.sockets.add(socket);
      socket.start((wsLike) => this.rooms.connect(socket, wsLike));
    });
  }

  private async mayConnect(address: string): Promise<boolean> {
    if (process.env.THROTTLE_DISABLED === "true") return true;
    return this.throttle.reserve(
      address,
      1,
      60_000,
      this.limits.connectsPerAddressPerMinute,
      "collab",
    );
  }

  private hasRoomFor(address: string): boolean {
    let sameAddress = 0;
    for (const socket of this.sockets) {
      if (socket.address === address) sameAddress += 1;
    }
    return (
      this.sockets.size < this.limits.sockets &&
      sameAddress < this.limits.socketsPerAddress
    );
  }

  /**
   * Makes place for one more socket that hasn't joined a room. The browsers
   * of people who sign in join at once, so the oldest is the least likely to
   * be theirs; refusing new ones would let idle sockets keep everyone out.
   */
  private closeOldestUnauthenticated(): void {
    // A set keeps the order in which its sockets were added.
    const waiting = [...this.sockets].filter((socket) => !socket.session);
    const tooMany = waiting.length - this.limits.unauthenticatedSockets + 1;
    for (const socket of waiting.slice(0, Math.max(0, tooMany))) {
      socket.close(COLLAB_CLOSE.limit, "limit", { discard: true });
    }
  }

  // -------------------------------------------------------------------------
  // Joining rooms
  // -------------------------------------------------------------------------

  async admit(
    socket: CollabSocket,
    ticket: string,
    name: string,
  ): Promise<Seat> {
    try {
      return await this.join(socket, ticket, name);
    } catch (error) {
      if (error instanceof JoinRefused) {
        // The other reasons are not the client's fault, and to get them it
        // needed a ticket, whose requests are rate-limited.
        if (error.reason === "ticket") socket.ticketRefused();
        throw error;
      }
      this.logger.error(`Could not check a join: ${(error as Error).message}`);
      throw new JoinRefused("unavailable");
    }
  }

  pageJoined(room: PageRoom, seat: Seat): void {
    this.pages.joined(seat.name, room, seat.isPlayer);
  }

  loadFailed(name: string): void {
    for (const seat of this.seats()) {
      if (seat.name === name && seat.state === "joining") {
        seat.socket.seats.delete(seat);
      }
    }
  }

  private async join(
    socket: CollabSocket,
    ticket: string,
    name: string,
  ): Promise<Seat> {
    if (!this.accepting) throw new JoinRefused("unavailable");
    const { room, epoch, userId, sessionId, projectId } =
      await this.tickets.redeem(ticket, name);
    // Everything a socket does is counted against one person and ends with
    // one session.
    if (
      socket.session &&
      (socket.session.userId !== userId ||
        socket.session.sessionId !== sessionId)
    ) {
      throw new JoinRefused("ticket");
    }
    this.assertBelowLimits(socket, userId, name);
    const seat = newSeat(
      socket,
      { userId, sessionId, projectId },
      { room, name, epoch },
    );
    // From here on, access changes are recorded on the seat.
    socket.session = { userId, sessionId };
    socket.seats.add(seat);
    try {
      await this.grantAccess(seat);
      if (!this.accepting) throw new JoinRefused("unavailable");
      return seat;
    } catch (error) {
      socket.seats.delete(seat);
      throw error;
    }
  }

  private assertBelowLimits(
    socket: CollabSocket,
    userId: string,
    name: string,
  ): void {
    const { limits } = this;
    let inRoom = 0;
    let ofUserInRoom = 0;
    let ofUser = 0;
    for (const seat of this.seats()) {
      const isOwn = seat.session.userId === userId;
      if (seat.name === name) {
        inRoom += 1;
        if (isOwn) ofUserInRoom += 1;
      }
      if (isOwn) ofUser += 1;
    }
    let socketsOfUser = 0;
    for (const other of this.sockets) {
      if (other !== socket && other.session?.userId === userId) {
        socketsOfUser += 1;
      }
    }
    if (
      inRoom >= limits.connectionsPerRoom ||
      ofUserInRoom >= limits.connectionsPerRoomPerUser ||
      ofUser >= limits.roomsPerUser ||
      socketsOfUser >= limits.socketsPerUser ||
      socket.seats.size >= limits.roomsPerSocket
    ) {
      throw new JoinRefused("full");
    }
  }

  /**
   * Gives the seat what its session may do, checked again when a change that
   * concerns it was announced during the check. Throws JoinRefused when that
   * is nothing.
   */
  private async grantAccess(seat: Seat): Promise<void> {
    for (;;) {
      seat.announced = [];
      seat.confirmedAt = Date.now();
      const grant = await this.access.check(seat.session);
      if (!grant || !mayBeIn(seat.room, grant)) throw new JoinRefused("access");
      // The check tells whose world it is, so only now is it known whether a
      // change to an owner's worlds concerns the seat.
      seat.ownerId = grant.ownerId;
      seat.isPlayer = grant.isPlayer;
      if (seat.announced.some((change) => concerns(change, seat))) continue;
      // No await between the line above and this one: from here on, a change
      // checks the seat like those of everyone in a room.
      seat.person = {
        connectionId: randomUUID(),
        userId: seat.session.userId,
        name: grant.name,
        avatarUrl: grant.avatarUrl,
        mode: grant.mode,
      };
      seat.state = "joining";
      return;
    }
  }

  // -------------------------------------------------------------------------
  // Losing access
  // -------------------------------------------------------------------------

  private async accessChanged(change: AccessAnnouncement): Promise<void> {
    for (const seat of this.seats()) {
      if (seat.state === "checking") seat.announced.push(change);
    }
    await this.checkAccess((seat) => concerns(change, seat));
  }

  /**
   * Checks again what the people in the matching seats may do, and closes the
   * sockets of those who lost access or whose mode changed. They then ask for
   * new tickets, which say what is left. Leaves out joins whose first check
   * isn't finished; see grantAccess.
   */
  private async checkAccess(matches: (seat: Seat) => boolean): Promise<void> {
    const groups = new Map<string, Seat[]>();
    for (const seat of this.seats()) {
      if (seat.state === "checking" || !matches(seat)) continue;
      const key = `${seat.session.sessionId} ${seat.session.projectId}`;
      groups.set(key, [...(groups.get(key) ?? []), seat]);
    }
    // One after another, so that a full check doesn't use up the database's
    // connections.
    for (const seats of groups.values()) await this.checkGroup(seats);
  }

  /** Checks seats of one session in one world. */
  private async checkGroup(seats: Seat[]): Promise<void> {
    const startedAt = Date.now();
    let grant: CollabGrant | null;
    try {
      grant = await this.access.check(seats[0]!.session);
    } catch (error) {
      this.logger.error(
        `Could not check access again: ${(error as Error).message}`,
      );
      for (const seat of seats) {
        if (startedAt - seat.confirmedAt > this.limits.accessStaleMs) {
          seat.socket.close(COLLAB_CLOSE.restart, "access not confirmed", {
            discard: true,
          });
        }
      }
      return;
    }
    for (const seat of seats) {
      if (
        grant &&
        mayBeIn(seat.room, grant) &&
        grant.mode === seat.person?.mode &&
        grant.isPlayer === seat.isPlayer
      ) {
        seat.confirmedAt = Math.max(seat.confirmedAt, startedAt);
      } else {
        seat.socket.close(COLLAB_CLOSE.accessChanged, "access changed", {
          discard: true,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Leaving the slot and shutting down
  // -------------------------------------------------------------------------

  /** Opens or drains to match the live-slot file. */
  private async followSlot(): Promise<void> {
    const deployment = this.config.deploymentSlot;
    let live: boolean;
    if (!deployment) live = true;
    else {
      const file = deployment.liveSlotFile;
      let slot: string | null;
      try {
        slot = await readLiveSlot(deployment);
      } catch (error) {
        return this.keepState(
          `Cannot read ${file}: ${(error as Error).message}`,
        );
      }
      if (slot === null) return this.keepState(`${file} is missing`);
      this.slotReadFailed = false;
      live = slot === deployment.slot;
    }
    if (this.state === "stopped") return;
    if (live) {
      if (this.drainTimer) clearTimeout(this.drainTimer);
      this.drainTimer = null;
      if (this.state !== "open") this.logger.log("Accepting sockets");
      this.state = "open";
    } else if (this.state === "open") {
      this.state = "draining";
      this.logger.log(
        `Slot is no longer live; closing sockets in ${this.limits.drainAfterMs / 1000} s`,
      );
      this.drainTimer = setTimeout(() => {
        this.drain().catch((error: Error) =>
          this.logger.error(`Could not drain: ${error.message}`),
        );
      }, this.limits.drainAfterMs);
      this.drainTimer.unref();
    }
  }

  private keepState(problem: string): void {
    if (this.slotReadFailed) return;
    this.slotReadFailed = true;
    this.logger.error(`${problem}; the co-editing socket stays ${this.state}`);
  }

  private async drain(): Promise<void> {
    this.drainTimer = null;
    this.state = "closed";
    // Stored first, so that people who connect to the other slot find what
    // they typed there. What they type during the save is stored when their
    // socket closes.
    await Promise.race([this.rooms.saveAll(), this.afterCloseTime()]);
    // The deploy may have turned back during the save.
    if (this.state !== "closed") return;
    this.logger.log(`Closing ${this.sockets.size} sockets of an idle slot`);
    this.closeAll();
  }

  private async shutDown(): Promise<void> {
    if (!this.config.coEditing.enabled) return;
    this.state = "stopped";
    this.timers.forEach((timer) => clearInterval(timer));
    if (this.drainTimer) clearTimeout(this.drainTimer);
    const deadline = Date.now() + this.limits.shutdownMs;
    await Promise.race([this.rooms.saveAll(), this.afterCloseTime()]);
    this.closeAll();
    const left = await this.rooms.settle(deadline - Date.now());
    if (left > 0) {
      this.logger.error(`${left} co-edited texts could not be stored in time`);
    }
    for (const socket of this.sockets) socket.terminate();
  }

  private closeAll(): void {
    for (const socket of this.sockets) {
      socket.close(COLLAB_CLOSE.restart, "service restart");
    }
  }

  /** A save that hangs must not keep the sockets open. */
  private afterCloseTime(): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, this.limits.closeMs).unref();
    });
  }

  private *seats(): Iterable<Seat> {
    for (const socket of this.sockets) yield* socket.seats;
  }

  /** Runs `run` every `ms`, skipping a turn while the last one is unfinished. */
  private every(ms: number, run: () => void | Promise<void>): void {
    let running = false;
    const turn = async () => {
      if (running) return;
      running = true;
      try {
        await run();
      } catch (error) {
        this.logger.error((error as Error).message);
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void turn(), ms);
    timer.unref();
    this.timers.push(timer);
  }
}

function newSeat(
  socket: CollabSocket,
  session: Seat["session"],
  joined: { room: Room; name: string; epoch: string | null },
): Seat {
  return {
    socket,
    session,
    ...joined,
    state: "checking",
    announced: [],
    person: null,
    isPlayer: false,
    ownerId: null,
    confirmedAt: 0,
    sync: "awaited",
    awarenessClient: null,
  };
}

/** Players are only in the rooms of their own pages. */
function mayBeIn(room: Room, { isPlayer }: CollabGrant): boolean {
  if (!isPlayer) return true;
  return isPageRoom(room) && room.page !== null;
}

/** Whether a change may have altered what the seat's session may do. */
function concerns(change: AccessAnnouncement, seat: Seat): boolean {
  if (change === "missed") return true;
  if ("projectId" in change) return seat.session.projectId === change.projectId;
  if ("ownerId" in change) return seat.ownerId === change.ownerId;
  return seat.session.userId === change.userId;
}

function isCollabRequest(req: IncomingMessage): boolean {
  return req.url === COLLAB_PATH || !!req.url?.startsWith(`${COLLAB_PATH}?`);
}

/** Answers an upgrade request without upgrading it. */
function refuse(connection: Duplex, status: number): void {
  connection.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    () => connection.destroy(),
  );
}
