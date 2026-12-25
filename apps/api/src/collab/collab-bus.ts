import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import Redis from "ioredis";
import {
  recordsChangedChannel,
  type RecordsChanged,
} from "../audit/record-changes";
import { AppConfig } from "../config/app.config";
import { SharedRedis } from "../redis/shared-redis";
import type { AccessChange } from "./access-changes";

/** What API processes tell each other about co-editing, by topic. */
export interface CollabMessages {
  "access-changed": AccessChange;
}

type Topic = keyof CollabMessages;
type Handler<T extends Topic> = (message: CollabMessages[T]) => void;

/**
 * Carries messages between the API processes that hold sockets, such as the
 * two slots of a blue/green deploy, over Redis. A process also receives its
 * own messages. Delivery is not guaranteed: a message published while Redis
 * is down reaches only this process, so a handler must have another way to
 * catch up (see onReconnect). Does nothing while co-editing is off.
 */
@Injectable()
export class CollabBus implements OnModuleDestroy {
  private readonly logger = new Logger(CollabBus.name);
  private readonly handlers = new Map<Topic, Set<Handler<Topic>>>();
  private recordHandler: ((change: RecordsChanged) => void) | null = null;
  private readonly reconnectHandlers = new Set<() => void>();
  private readonly prefix: string;
  private readonly recordsChannel: string;
  /** A connection that subscribes can do nothing else, so it is separate. */
  private subscriber: Redis | null = null;

  constructor(
    private readonly redis: SharedRedis,
    private readonly config: AppConfig,
  ) {
    this.prefix = `${config.queuePrefix}:collab:`;
    this.recordsChannel = recordsChangedChannel(config);
  }

  /** Call after the change is committed. Never throws. */
  async publish<T extends Topic>(
    topic: T,
    message: CollabMessages[T],
  ): Promise<void> {
    if (!this.config.coEditing.enabled) return;
    try {
      await this.redis.publish(this.prefix + topic, JSON.stringify(message));
    } catch (error) {
      this.logger.warn(
        `Could not publish ${topic} to other processes: ${(error as Error).message}`,
      );
      this.deliver(topic, message);
    }
  }

  subscribe<T extends Topic>(topic: T, handler: Handler<T>): void {
    const known = this.handlers.get(topic) ?? new Set();
    known.add(handler as Handler<Topic>);
    this.handlers.set(topic, known);
    this.listenTo(this.prefix + topic);
  }

  /** Calls `handler` with the records that each committed change touched. */
  subscribeRecords(handler: (change: RecordsChanged) => void): void {
    this.recordHandler = handler;
    this.listenTo(this.recordsChannel);
  }

  /** Calls `handler` when messages may have been missed: Redis is back. */
  onReconnect(handler: () => void): void {
    this.reconnectHandlers.add(handler);
  }

  onModuleDestroy(): void {
    this.subscriber?.disconnect();
  }

  private listenTo(channel: string): void {
    this.connect()
      .subscribe(channel)
      .catch((error: Error) =>
        this.logger.error(
          `Could not subscribe to ${channel}: ${error.message}`,
        ),
      );
  }

  private connect(): Redis {
    if (this.subscriber) return this.subscriber;
    // Unlike SharedRedis, commands wait for the connection: a subscription
    // must be made however late Redis comes up. ioredis repeats it after
    // each reconnect.
    const subscriber = new Redis(this.config.redis.url, {
      maxRetriesPerRequest: null,
    });
    subscriber.on("error", () => undefined);
    subscriber.on("message", (channel: string, body: string) => {
      if (channel === this.recordsChannel) {
        this.recordHandler?.(JSON.parse(body) as RecordsChanged);
        return;
      }
      this.deliver(
        channel.slice(this.prefix.length) as Topic,
        JSON.parse(body) as CollabMessages[Topic],
      );
    });
    let connectedBefore = false;
    subscriber.on("ready", () => {
      if (connectedBefore) this.reconnectHandlers.forEach((call) => call());
      connectedBefore = true;
    });
    this.subscriber = subscriber;
    return subscriber;
  }

  private deliver(topic: Topic, message: CollabMessages[Topic]): void {
    this.handlers.get(topic)?.forEach((handler) => handler(message));
  }
}
