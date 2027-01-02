import { Injectable } from "@nestjs/common";

const KB = 1024;
const MB = 1024 * KB;

/**
 * What one client, one person, and one room may use of an API process, and
 * the times the socket server works with. A provider, so tests can lower
 * them.
 */
@Injectable()
export class CollabLimits {
  /** Largest message; a bigger one closes the socket. */
  messageBytes = 1 * MB;
  /**
   * Work one socket may ask for: a burst, and what it earns back a second.
   * Typing sends about 30 messages a second. Bytes also count what a message
   * makes the server encode, such as a whole text for a sync request.
   */
  messageBurst = 400;
  messagesPerSecond = 100;
  byteBurst = 8 * MB;
  bytesPerSecond = 512 * KB;
  /** Unsent output kept for a client that reads too slowly. */
  outputBytes = 8 * MB;

  /**
   * A text's stored state. 100,000 characters typed by hand take about 0.2 MB.
   * Changes that wait for a missing one have no limit of their own, because a
   * room never keeps any (see CollabRooms).
   */
  roomBytes = 3 * MB;
  connectionsPerRoom = 50;
  /** A person with one text in many tabs leaves places for the others. */
  connectionsPerRoomPerUser = 10;
  roomsPerSocket = 10;
  /** A tab uses up to two for its page, and one for each text in it. */
  roomsPerUser = 60;
  /** A tab uses one for its page, and one for each text in it. */
  socketsPerUser = 40;
  /** People at one address, or IPv6 network, share it, so it allows a group with many tabs. */
  socketsPerAddress = 100;
  connectsPerAddressPerMinute = 120;
  /** At the limit, a new socket replaces the oldest without a room. */
  unauthenticatedSockets = 500;
  /** All a socket may send before it joins a room; a ticket is under 1 KB. */
  unauthenticatedBytes = 64 * KB;
  sockets = 2_000;
  refusedTicketsPerSocket = 5;

  /** How long a socket may stay open without joining a room. */
  joinMs = 5_000;
  /** Shorter than Cloudflare's 100 s idle limit and the provider's 30 s. */
  heartbeatMs = 20_000;
  /** How long a closed socket may take to answer before it is cut. */
  closeMs = 5_000;
  accessCheckMs = 30_000;
  /** Access that could not be checked for this long is taken as lost. */
  accessStaleMs = 120_000;

  /** A text is saved this long after typing stops, and at least this often. */
  saveAfterMs = 2_000;
  saveAtLeastMs = 10_000;
  saveRetryMs = 10_000;
  /**
   * How often every open text is compared with its record. A change that is
   * announced reaches the text at once.
   */
  refreshMs = 30_000;

  /** An open page is told of changes, or read for a player, this often. */
  pageUpdateMs = 2_000;

  slotPollMs = 2_000;
  /**
   * How long a slot that stopped being live keeps its sockets. The deploy
   * script moves traffic up to 30 s after it changes the live slot, and may
   * still move both back.
   */
  drainAfterMs = 45_000;
  /** Time to store every room at shutdown, inside PM2's 60 s kill_timeout. */
  shutdownMs = 20_000;
  /**
   * The end of that time, for storing the texts whose save isn't finished as
   * they are, without converting them.
   */
  storeUnsavedMs = 5_000;
}
