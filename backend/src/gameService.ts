import { z } from "zod";
// subscribe/unsubscribe go through the manager so channels survive a forced reconnect
import { getClient, subscribe, unsubscribe } from "./redisClient.js";
import { nanoid } from "nanoid";
import { timingSafeEqual } from "crypto";
import OpenAI from "openai";
import { getContextualLore, initializeDefaultLore } from "./loreService.js";

// Track active session subscribers to prevent duplicates
const activeSubscribers = new Set<string>();

// Export for cleanup during shutdown
export const getActiveSubscribers = () => activeSubscribers;

export async function cleanupAllSubscribers() {
  try {
    for (const sessionId of Array.from(activeSubscribers)) {
      const channel = `game:${sessionId}:updates`;
      await unsubscribe(channel);
      console.log(`✅ Unsubscribed from channel: ${channel}`);
    }
    activeSubscribers.clear();
    console.log("✅ All session subscribers cleaned up");
  } catch (error) {
    console.error("❌ Error cleaning up subscribers:", error);
  }
}

// Initialize OpenAI with error handling
let openai: OpenAI | null = null;
try {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.warn(
      "⚠️ OpenAI API key not configured - AI features will be disabled"
    );
  } else {
    // The SDK default is a 10 min timeout with 2 retries; a session is locked while the DM answers
    openai = new OpenAI({ apiKey, timeout: 30_000, maxRetries: 1 });
    console.log("✅ OpenAI initialized successfully");
  }
} catch (error) {
  console.error("❌ Failed to initialize OpenAI:", error);
  console.warn("⚠️ AI features will be disabled");
}

const eventSchema = z.object({
  action: z.string(),
  location: z.string().optional(),
  target: z.string().optional(),
});

export type EventData = z.infer<typeof eventSchema>;

// Retry configuration for Redis operations
const MAX_RETRIES = 3;
const RETRY_DELAY = 1000;

async function retryOperation<T>(
  operation: () => Promise<T>,
  operationName: string,
  maxRetries = MAX_RETRIES
): Promise<T> {
  let lastError: Error;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      console.warn(
        `⚠️ ${operationName} attempt ${attempt} failed:`,
        lastError.message
      );

      if (attempt === maxRetries) {
        throw new Error(
          `${operationName} failed after ${maxRetries} attempts: ${lastError.message}`
        );
      }

      // Wait before retrying
      await new Promise((resolve) =>
        setTimeout(resolve, RETRY_DELAY * attempt)
      );
    }
  }

  throw lastError!;
}

// Sessions expire after this long without activity.
const SESSION_TTL_SECONDS = 24 * 60 * 60;
// Turns of history sent to the AI (one player command + one DM reply each).
const HISTORY_TURNS = 10;

const playerLabel = (playerId: string) =>
  playerId === "DM" ? "DM" : `Player ${playerId.slice(0, 4)}`;

// Constant-time string compare for secrets
export const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function isSessionOwner(
  sessionId: string,
  token: string
): Promise<boolean> {
  const owner = await getClient().hGet(`game:${sessionId}:state`, "owner_token");
  return !!owner && !!token && safeEqual(owner, token);
}

export async function sessionExists(sessionId: string): Promise<boolean> {
  return (await getClient().hExists(`game:${sessionId}:state`, "status")) === 1;
}

// Marks activity and pushes back expiry; only call for sessions that exist.
async function touchSession(sessionId: string): Promise<void> {
  await getClient()
    .multi()
    .hSet(`game:${sessionId}:state`, "last_activity", String(Date.now()))
    .expire(`game:${sessionId}:state`, SESSION_TTL_SECONDS)
    .expire(`game:${sessionId}:events`, SESSION_TTL_SECONDS)
    .expire(`game:${sessionId}:players`, SESSION_TTL_SECONDS)
    .exec();
}

export async function getSessionHistory(
  sessionId: string,
  count = 50
): Promise<
  Array<{ playerId: string; action: string; text: string; timestamp: number }>
> {
  const entries = await getClient().xRevRange(
    `game:${sessionId}:events`,
    "+",
    "-",
    { COUNT: count }
  );
  return entries.reverse().map((entry: any) => {
    let event: { action?: string; target?: string } = {};
    try {
      event = JSON.parse(entry.message.event || "{}");
    } catch {}
    return {
      playerId: entry.message.playerId,
      action: event.action || "unknown",
      text: event.target || "",
      timestamp: Number(entry.message.timestamp),
    };
  });
}

// shortcut: assumes a single backend instance (no sockets survive a restart); with several instances, track players per instance
export async function clearAllPlayers(): Promise<void> {
  const keys = await getClient().keys("game:*:players");
  if (keys.length > 0) await getClient().del(keys);
}

// Returns a secret owner token; only its holder may delete the session
export async function createGameSession(): Promise<{
  sessionId: string;
  ownerToken: string;
}> {
  try {
    const sessionId = nanoid(10);
    const ownerToken = nanoid(32);
    const key = `game:${sessionId}:state`;

    await retryOperation(
      () =>
        getClient()
          .multi()
          .hSet(key, {
            status: "active",
            created_at: String(Date.now()),
            last_activity: String(Date.now()),
            owner_token: ownerToken,
          })
          .expire(key, SESSION_TTL_SECONDS)
          .exec(),
      "Create game session"
    );

    console.log(`✅ Created game session: ${sessionId}`);
    return { sessionId, ownerToken };
  } catch (error) {
    console.error("❌ Failed to create game session:", error);
    throw new Error(
      `Failed to create game session: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}

export async function logEvent(
  sessionId: string,
  playerId: string,
  eventData: EventData
): Promise<void> {
  try {
    const validatedEvent = eventSchema.parse(eventData);
    const key = `game:${sessionId}:events`;

    await retryOperation(
      () =>
        getClient()
          .multi()
          .xAdd(key, "*", {
            playerId,
            event: JSON.stringify(validatedEvent),
            timestamp: String(Date.now()),
          })
          .expire(key, SESSION_TTL_SECONDS)
          .exec(),
      "Log event"
    );

    console.log(
      `✅ Logged event for session ${sessionId}:`,
      validatedEvent.action
    );
  } catch (error) {
    console.error("❌ Failed to log event:", error);
    throw new Error(
      `Failed to log event: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}

export async function getAIResponse(
  sessionId: string,
  playerId: string,
  command: string
): Promise<string> {
  const publish = (data: object) =>
    getClient().publish(
      `game:${sessionId}:updates`,
      JSON.stringify({ ...data, playerId, command, timestamp: Date.now() })
    );

  try {
    const stateKey = `game:${sessionId}:state`;

    // Read history before logging this command so the prompt doesn't repeat it
    const [history, state] = await Promise.all([
      retryOperation(
        () => getSessionHistory(sessionId, HISTORY_TURNS * 2),
        "Get game history"
      ),
      retryOperation(() => getClient().hGetAll(stateKey), "Get game state"),
    ]);

    await logEvent(sessionId, playerId, { action: "command", target: command });
    await touchSession(sessionId);
    // Everyone in the session sees who acted before the DM answers
    await publish({ type: "command" });

    // Never send the owner token to the AI: it could repeat it to every player
    const { owner_token: _ownerToken, ...gameState } = state || {};
    const storyHistory = history
      .map((entry) => `${playerLabel(entry.playerId)}: ${entry.text}`)
      .join("\n");

    // Get contextual lore for enhanced AI responses
    const loreContext = await getContextualLore(
      command,
      storyHistory.split("\n")
    );

    const prompt = `You are a text-based RPG game master. 

Current game state: ${JSON.stringify(gameState, null, 2)}

Story so far:
${storyHistory || "This is the beginning of the adventure."}

${playerLabel(playerId)} now does: "${command}"

${loreContext}

Describe what happens next in a vivid, engaging way. Keep your response under 200 words. Use the world knowledge provided to make your response consistent with the established lore.`;

    // Call OpenAI API with error handling
    if (!openai) {
      const fallbackResponse =
        "The AI is currently unavailable. Please try again later.";
      await publish({ type: "narrative", narrative: fallbackResponse, error: true });
      return fallbackResponse;
    }

    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 500,
      temperature: 0.8,
    });

    const narrative =
      // The model sometimes copies the "DM:" label used in the history lines
      response.choices[0].message.content?.trim().replace(/^DM:\s*/i, "") ||
      "The world is silent.";

    // Store the DM's reply so later turns and late joiners see it
    // (skip if the session was deleted while the AI was answering)
    if (await sessionExists(sessionId)) {
      await logEvent(sessionId, "DM", { action: "narrative", target: narrative });
    }
    await retryOperation(
      () => publish({ type: "narrative", narrative }),
      "Publish narrative"
    );

    console.log(`✅ Generated AI response for session ${sessionId}`);
    return narrative;
  } catch (error) {
    console.error("❌ Failed to get AI response:", error);

    // Provide more specific error messages
    let fallbackResponse =
      "The world seems to be experiencing some technical difficulties. Please try your command again.";

    if (error instanceof Error) {
      if (error.message.includes("rate limit")) {
        fallbackResponse =
          "The AI is currently busy. Please wait a moment and try again.";
      } else if (error.message.includes("quota")) {
        fallbackResponse = "AI service quota exceeded. Please try again later.";
      } else if (
        error.message.includes("network") ||
        error.message.includes("timeout")
      ) {
        fallbackResponse =
          "Network connection issue. Please check your connection and try again.";
      }
    }

    try {
      // The fallback narrative tells every player what happened, so don't also
      // throw (the caller would send the sender a second, generic error)
      await publish({ type: "narrative", narrative: fallbackResponse, error: true });
      return fallbackResponse;
    } catch (publishError) {
      console.error("❌ Failed to publish fallback response:", publishError);
    }

    throw new Error(
      `Failed to get AI response: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}

export async function setupSessionSubscriber(sessionId: string, io: any) {
  try {
    // Check if subscriber already exists for this session
    if (activeSubscribers.has(sessionId)) {
      console.log(`✅ Subscriber already exists for session: ${sessionId}`);
      return;
    }

    const channel = `game:${sessionId}:updates`;

    await subscribe(channel, (message: string) => {
      try {
        const data = JSON.parse(message);
        io.to(sessionId).emit("game:update", data);
      } catch (error) {
        console.error("❌ Error parsing pub/sub message:", error);
        // Emit error to client
        io.to(sessionId).emit("game:error", {
          message: "Failed to process game update",
          timestamp: Date.now(),
        });
      }
    });

    // Mark this session as having an active subscriber
    activeSubscribers.add(sessionId);
    console.log(`✅ Subscribed to channel: ${channel}`);
  } catch (error) {
    console.error("❌ Failed to setup session subscriber:", error);
    throw new Error(
      `Failed to setup session subscriber: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}

export async function removeSessionSubscriber(sessionId: string) {
  try {
    const channel = `game:${sessionId}:updates`;
    await unsubscribe(channel);
    activeSubscribers.delete(sessionId);
    console.log(`✅ Unsubscribed from channel: ${channel}`);
  } catch (error) {
    console.error("❌ Failed to remove session subscriber:", error);
  }
}

export async function getActiveSessions(): Promise<
  Array<{
    sessionId: string;
    playerCount: number;
    createdAt: number;
    lastActivity: number;
  }>
> {
  try {
    const client = getClient();

    // Get all game session keys
    const sessionKeys = await client.keys("game:*:state");
    const sessions = [];

    for (const key of sessionKeys) {
      const sessionId = key.split(":")[1];
      const state = await client.hGetAll(key);

      if (state.status === "active" || state.status === "initializing") {
        // Get player count from session
        const playerCount =
          (await client.sCard(`game:${sessionId}:players`)) || 0;
        const lastActivity = parseInt(state.last_activity || "0");

        sessions.push({
          sessionId,
          playerCount: parseInt(playerCount.toString()),
          createdAt: parseInt(state.created_at || "0"),
          lastActivity,
        });
      }
    }

    // Sort by last activity (most recent first)
    return sessions.sort((a, b) => b.lastActivity - a.lastActivity);
  } catch (error) {
    console.error("❌ Failed to get active sessions:", error);
    return [];
  }
}

export async function getSessionDetails(sessionId: string): Promise<{
  sessionId: string;
  playerCount: number;
  createdAt: number;
  lastActivity: number;
  status: string;
} | null> {
  try {
    const client = getClient();
    const state = await client.hGetAll(`game:${sessionId}:state`);

    if (!state.status) {
      return null; // Session doesn't exist
    }

    const playerCount = (await client.sCard(`game:${sessionId}:players`)) || 0;

    return {
      sessionId,
      playerCount: parseInt(playerCount.toString()),
      createdAt: parseInt(state.created_at || "0"),
      lastActivity: parseInt(state.last_activity || "0"),
      status: state.status,
    };
  } catch (error) {
    console.error("❌ Failed to get session details:", error);
    return null;
  }
}

export async function joinSession(
  sessionId: string,
  playerId: string
): Promise<boolean> {
  try {
    const client = getClient();

    // Check if session exists and is active
    const state = await client.hGetAll(`game:${sessionId}:state`);
    if (!state.status || state.status === "ended") {
      return false;
    }

    // Add player to session
    await client.sAdd(`game:${sessionId}:players`, playerId);
    await touchSession(sessionId);

    console.log(`✅ Player ${playerId} joined session ${sessionId}`);
    return true;
  } catch (error) {
    console.error("❌ Failed to join session:", error);
    return false;
  }
}

export async function leaveSession(
  sessionId: string,
  playerId: string
): Promise<void> {
  try {
    const client = getClient();
    await client.sRem(`game:${sessionId}:players`, playerId);

    // Don't recreate the state hash of a session that was deleted
    if (await sessionExists(sessionId)) await touchSession(sessionId);

    console.log(`✅ Player ${playerId} left session ${sessionId}`);
  } catch (error) {
    console.error("❌ Failed to leave session:", error);
  }
}

export async function deleteSession(sessionId: string): Promise<boolean> {
  try {
    const client = getClient();

    // Check if session exists
    const state = await client.hGetAll(`game:${sessionId}:state`);
    if (!state.status) {
      return false; // Session doesn't exist
    }

    // Delete all session data
    await client.del(`game:${sessionId}:state`);
    await client.del(`game:${sessionId}:events`);
    await client.del(`game:${sessionId}:players`);

    // Remove session subscriber
    await removeSessionSubscriber(sessionId);

    console.log(`✅ Session ${sessionId} deleted successfully`);
    return true;
  } catch (error) {
    console.error("❌ Failed to delete session:", error);
    return false;
  }
}
