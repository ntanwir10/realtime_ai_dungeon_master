import { createClient, RedisClientType } from "redis";
import dotenv from "dotenv";

dotenv.config();

// Never give up reconnecting: returning an Error here makes node-redis stop for good,
// which left pub/sub dead until a restart. Back off 1s, 2s, ... capped at 5s.
const reconnectStrategy = (retries: number) => Math.min((retries + 1) * 1000, 5000);

const WATCHDOG_INTERVAL_MS = 5000;
const WATCHDOG_PING_TIMEOUT_MS = 3000;

class RedisManager {
  private client: RedisClientType;
  private subscriber: RedisClientType;
  private isConnected = false;

  constructor() {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) {
      throw new Error("REDIS_URL environment variable is required");
    }

    // disableOfflineQueue: while Redis is down, commands fail at once instead of
    // queueing, so requests return an error rather than hanging
    this.client = createClient({
      url: redisUrl,
      disableOfflineQueue: true,
      socket: { reconnectStrategy },
    });

    // Re-subscribes its channels automatically after a reconnect
    this.subscriber = createClient({
      url: redisUrl,
      disableOfflineQueue: true,
      socket: { reconnectStrategy },
    });

    this.setupEventHandlers();
  }

  private setupEventHandlers() {
    // Client event handlers
    this.client.on("error", (err: Error) => {
      console.error("Redis Client Error:", err.message);
      this.isConnected = false;
    });

    this.client.on("connect", () => {
      console.log("✅ Connected to Redis Client");
      this.isConnected = true;
    });

    this.client.on("reconnecting", () => {
      console.log("🔄 Reconnecting to Redis Client...");
      this.isConnected = false;
    });

    this.client.on("ready", () => {
      console.log("✅ Redis Client ready");
      this.isConnected = true;
    });

    // Subscriber event handlers
    this.subscriber.on("error", (err: Error) => {
      console.error("Redis Subscriber Error:", err.message);
    });

    this.subscriber.on("connect", () => {
      console.log("✅ Connected to Redis Subscriber");
    });

    this.subscriber.on("reconnecting", () => {
      console.log("🔄 Reconnecting to Redis Subscriber...");
    });

    this.subscriber.on("ready", () => {
      console.log("✅ Redis Subscriber ready");
    });
  }

  async connect(): Promise<void> {
    try {
      await Promise.all([this.client.connect(), this.subscriber.connect()]);
      console.log("✅ All Redis connections established");
      this.startWatchdog(this.client, "client");
      this.startWatchdog(this.subscriber, "subscriber", () => this.resubscribeAll());
    } catch (error) {
      console.error("❌ Failed to connect to Redis:", error);
      throw new Error(
        `Redis connection failed: ${
          error instanceof Error ? error.message : "Unknown error"
        }`
      );
    }
  }

  async disconnect(): Promise<void> {
    try {
      await Promise.all([
        this.client.disconnect(),
        this.subscriber.disconnect(),
      ]);
      console.log("✅ Redis connections closed");
    } catch (error) {
      console.error("❌ Error disconnecting from Redis:", error);
    }
  }

  getClient(): RedisClientType {
    if (!this.isConnected) {
      throw new Error("Redis client is not connected");
    }
    return this.client;
  }

  getSubscriber(): RedisClientType {
    return this.subscriber;
  }

  // Channels are tracked here so they can be restored after a forced reconnect:
  // destroy() clears node-redis's own subscription list.
  private channels = new Map<string, (message: string) => void>();

  async subscribe(channel: string, listener: (message: string) => void) {
    await this.subscriber.subscribe(channel, listener);
    this.channels.set(channel, listener);
  }

  async unsubscribe(channel: string) {
    this.channels.delete(channel);
    await this.subscriber.unsubscribe(channel);
  }

  private async resubscribeAll() {
    for (const [channel, listener] of this.channels) {
      // One failure must not leave the remaining sessions without updates
      await this.subscriber
        .subscribe(channel, listener)
        .catch((error) => console.error(`❌ Failed to resubscribe to ${channel}:`, error));
    }
  }

  // node-redis 5.8 can mark a client "ready" on a socket that already closed (seen when a
  // reconnect races a Redis shutdown) and then never reconnects, so every command hangs.
  // PING regularly; if a PING hangs, force a fresh connection.
  private startWatchdog(
    client: RedisClientType,
    name: string,
    afterReconnect?: () => Promise<void>
  ) {
    let checking = false;
    setInterval(async () => {
      // Not ready means node-redis is already reconnecting by itself
      if (checking || !client.isReady) return;
      checking = true;
      let timer: NodeJS.Timeout | undefined;
      const hung = await Promise.race([
        // Errors (e.g. LOADING) are node-redis's to handle; only a hang means stuck
        client.ping().then(
          () => false,
          () => false
        ),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(true), WATCHDOG_PING_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(timer);
      if (hung) {
        console.error(
          `⚠️ Redis ${name} stopped answering while marked ready; forcing a fresh connection`
        );
        try {
          client.destroy(); // rejects the hung commands so their requests can fail
          await client.connect(); // retries forever with reconnectStrategy
          await afterReconnect?.();
          console.log(`✅ Redis ${name} reconnected by the watchdog`);
        } catch (error) {
          console.error(`❌ Redis ${name} watchdog reconnect failed:`, error);
        }
      }
      checking = false;
    }, WATCHDOG_INTERVAL_MS).unref();
  }

  isClientConnected(): boolean {
    return this.isConnected;
  }
}

const redisManager = new RedisManager();

export const connection = redisManager.connect();

// Export functions that ensure connection is established
export const getClient = () => redisManager.getClient();
export const getSubscriber = () => redisManager.getSubscriber();
export const subscribe = (channel: string, listener: (message: string) => void) =>
  redisManager.subscribe(channel, listener);
export const unsubscribe = (channel: string) => redisManager.unsubscribe(channel);

// For backward compatibility, export the manager instance
// (server.ts's graceful shutdown closes these connections)
export { redisManager };
