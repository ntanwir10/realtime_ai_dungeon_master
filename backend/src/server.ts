import express, { Request, Response, NextFunction } from "express";
import dotenv from "dotenv";
import { createServer } from "http";
import { Server, Socket } from "socket.io";
import cors from "cors";
import { createHash } from "crypto";
import {
  generalLimiter,
  sessionCreationLimiter,
  loreLimiter,
  allowCommand,
  allowJoin,
  allowAction,
  COMMANDS_PER_MINUTE,
} from "./utils/rateLimiter.js";
import { errorHandler, asyncHandler } from "./utils/errorHandler.js";
import {
  createGameSession,
  sessionExists,
  isSessionOwner,
  safeEqual,
  getSessionHistory,
  getCharacters,
  getCharacter,
  getQuest,
  getScene,
  getSuggestions,
  createCharacter,
  changeCharacter,
  logEvent,
  publishUpdate,
  resetSessionsOnStartup,
  setupSessionSubscriber,
  getActiveSessions,
  getSessionDetails,
  joinSession,
  MAX_PLAYERS_PER_SESSION,
  leaveSession,
  deleteSession,
  cleanupAllSubscribers,
} from "./gameService.js";
import { CAMPAIGNS, CLASSES, POTION, SHOP_LIST, buyItem, campaignById, drinkPotion, isDown, type Character, type ItemResult } from "./rules.js";
import { submitAction, markActive, onPresenceChange, clearRound, getRoundStatus, withItemLock } from "./rounds.js";
import { initializeDefaultLore } from "./loreService.js";
import {
  connection as redisConnection,
  getClient,
  getSubscriber,
} from "./redisClient.js";
import { validateEnvironment } from "./utils/envValidation.js";

dotenv.config();

// Validate environment variables before starting
try {
  validateEnvironment();
} catch (error) {
  console.error("❌ Environment validation failed:", error);
  process.exit(1);
}

const app = express();
const httpServer = createServer(app);
const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:5175",
  process.env.FRONTEND_URL || "http://localhost:5173",
];
const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    credentials: true,
  },
  pingTimeout: 60000,
  pingInterval: 25000,
});

const port = process.env.PORT || 3001;
const MAX_COMMAND_LENGTH = 500;
const MAX_CONNECTIONS_PER_IP = 20;

// Number of trusted proxies in front of the backend (1 behind the nginx container).
// Only set it when every request really comes through those proxies: otherwise
// clients can forge X-Forwarded-For and dodge the per-IP limits.
const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY) || 0;
if (TRUST_PROXY_HOPS > 0) app.set("trust proxy", TRUST_PROXY_HOPS); // fixes req.ip for REST

// Same rule for sockets, which `trust proxy` doesn't cover: the client is the address
// our last trusted proxy appended to X-Forwarded-For.
const socketIp = (socket: Socket): string => {
  const forwarded = String(socket.handshake.headers["x-forwarded-for"] ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return TRUST_PROXY_HOPS > 0 && forwarded.length >= TRUST_PROXY_HOPS
    ? forwarded[forwarded.length - TRUST_PROXY_HOPS]
    : socket.handshake.address;
};

// Per-instance state: sockets and their rooms live on this process anyway
const connectionsPerIp = new Map<string, number>();

// Public player id derived from a secret key the browser keeps: it survives refreshes and
// reconnects, and seeing someone's (public) id doesn't let you act as them.
// Clients without a key get a per-connection id, as before.
const playerIdFrom = (socket: Socket, key: unknown): string =>
  typeof key === "string" && key.length >= 16 && key.length <= 100
    ? createHash("sha256").update(key).digest("hex").slice(0, 16)
    : socket.id;

// Take a player out of a session's list and tell the room, unless the same player is still
// there in another tab (one player key per browser). The leaving socket is no longer in the room.
async function leaveUnlessStillHere(sessionId: string, playerId: string) {
  const stillHere = (await io.in(sessionId).fetchSockets()).some(
    (other) => other.data.playerId === playerId
  );
  if (stillHere) return;
  await leaveSession(sessionId, playerId);
  onPresenceChange(sessionId).catch((error) => console.error("❌ Round update failed:", error));
  const name = (await getCharacter(sessionId, playerId).catch(() => null))?.name;
  io.to(sessionId).emit("game:player_left", { playerId, name, sessionId, timestamp: Date.now() });
}

// Buying and drinking share their gates (see changeCharacter) and what follows a success
async function itemAction(socket: Socket, shop: boolean, run: (character: Character) => ItemResult) {
  const fail = (message: string, code: string) => socket.emit("game:error", { message, code, timestamp: Date.now() });
  try {
    const { sessionId, playerId } = socket.data;
    if (!sessionId) return fail("Not joined to any session", "NOT_JOINED");
    if (!(await allowAction(socketIp(socket)))) {
      return fail("You're doing that too quickly. Please wait a moment.", "RATE_LIMITED");
    }
    const locked = withItemLock(sessionId, () => changeCharacter(sessionId, playerId, { shop }, run));
    if (!locked) return fail("Wait until the DM finishes this round.", "ROUND_RESOLVING");
    const result = await locked;
    if (!result.ok) return fail(result.error, result.code);
    // The write is committed: a failure from here on must not report the item action as failed (a retry would buy twice)
    try {
      await logEvent(sessionId, "System", { action: "system", target: result.text });
      await publishUpdate(sessionId, { type: "party", characters: await getCharacters(sessionId, [playerId]) });
      await publishUpdate(sessionId, { type: "system", text: result.text });
    } catch (error) {
      console.error("❌ Item action saved but not announced:", error);
    }
  } catch (error) {
    console.error("❌ Error in shop action:", error);
    fail("That didn't work. Please try again.", "ITEM_FAILED");
  }
}

// CORS middleware
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
  })
);

// Middleware
app.use(generalLimiter);
// Every endpoint takes small JSON bodies; none takes form data
app.use(express.json({ limit: "100kb" }));

// Request logging middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  console.log(`📨 ${req.method} ${req.path} - ${req.ip}`);
  next();
});

// Root route handler
app.get("/", (req: Request, res: Response) => {
  res.json({
    success: true,
    message: "AI Dungeon Master API",
    version: "1.0.0",
    endpoints: {
      health: "/api/health",
      sessions: "/api/sessions",
      game: "/api/game",
      lore: "/api/lore",
    },
  });
});

async function startServer() {
  try {
    console.log("🚀 Starting AI Dungeon Master server...");

    // Ensure Redis connection is established before starting the server
    await redisConnection;
    console.log("✅ Redis client connected successfully.");

    // Rebuild the session index; no sockets survive a restart, so player lists are stale
    await resetSessionsOnStartup();

    // Initialize lore system
    try {
      await initializeDefaultLore();
      console.log("✅ Lore system initialized successfully.");
    } catch (error) {
      console.error("❌ Failed to initialize lore system:", error);
      console.warn("⚠️ Continuing without lore system...");
    }

    // Game session creation endpoint
    app.get("/api/game", (req: Request, res: Response) => {
      res.json({
        success: true,
        message: "Game API endpoint",
        description:
          "Create a new game session by sending a POST request to this endpoint",
        example: {
          method: "POST",
          url: "/api/game",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        },
      });
    });

    app.post(
      "/api/game",
      sessionCreationLimiter,
      asyncHandler(async (req: Request, res: Response) => {
        console.log("🎮 Creating new game session...");
        const campaign = req.body?.campaign;
        if (campaign !== undefined && (typeof campaign !== "string" || !campaignById(campaign))) {
          return res.status(400).json({
            success: false,
            message: `Unknown campaign. Pick one of: ${CAMPAIGNS.map((c) => c.id).join(", ")}`,
          });
        }
        const { sessionId, ownerToken } = await createGameSession(campaign);
        console.log(`✅ Created new game session: ${sessionId}`);
        res.status(201).json({
          success: true,
          sessionId,
          ownerToken, // secret: the creator sends it back to delete the session
          message: "Game session created successfully",
        });
      })
    );

    app.get("/api/campaigns", (req: Request, res: Response) => {
      res.json({
        success: true,
        campaigns: CAMPAIGNS.map(({ id, title, goal }) => ({ id, title, goal })),
      });
    });

    // Get active sessions for multiplayer discovery
    app.get("/api/sessions", async (req: Request, res: Response) => {
      try {
        const sessions = await getActiveSessions();
        console.log(`✅ Retrieved ${sessions.length} active sessions`);
        res.json({
          success: true,
          sessions,
        });
      } catch (error) {
        console.error("❌ Error getting active sessions:", error);
        res.status(500).json({
          success: false,
          message: "Failed to get active sessions",
          error:
            process.env.NODE_ENV === "development" ? String(error) : undefined,
        });
      }
    });

    // Get specific session details
    app.get("/api/sessions/:sessionId", async (req: Request, res: Response) => {
      try {
        const { sessionId } = req.params;
        const session = await getSessionDetails(sessionId);

        if (!session) {
          return res.status(404).json({
            success: false,
            message: "Session not found",
          });
        }

        res.json({
          success: true,
          session,
        });
      } catch (error) {
        console.error("❌ Error getting session details:", error);
        res.status(500).json({
          success: false,
          message: "Failed to get session details",
          error:
            process.env.NODE_ENV === "development" ? String(error) : undefined,
        });
      }
    });

    // Delete a session
    app.delete(
      "/api/sessions/:sessionId",
      async (req: Request, res: Response) => {
        try {
          const { sessionId } = req.params;
          if (!(await sessionExists(sessionId))) {
            return res.status(404).json({
              success: false,
              message: "Session not found",
            });
          }

          // Session ids are public (listed on the menu), so deleting needs the creator's token
          if (!(await isSessionOwner(sessionId, req.get("X-Owner-Token") || ""))) {
            return res.status(403).json({
              success: false,
              message: "Only the session's creator can delete it",
            });
          }

          const deleted = await deleteSession(sessionId);
          clearRound(sessionId);
          if (!deleted) {
            return res.status(404).json({
              success: false,
              message: "Session not found",
            });
          }

          // Tell players still inside, then drop them from the room
          io.to(sessionId).emit("game:session_deleted", {
            sessionId,
            timestamp: Date.now(),
          });
          io.in(sessionId).socketsLeave(sessionId);

          res.json({
            success: true,
            message: "Session deleted successfully",
          });
        } catch (error) {
          console.error("❌ Error deleting session:", error);
          res.status(500).json({
            success: false,
            message: "Failed to delete session",
            error:
              process.env.NODE_ENV === "development"
                ? String(error)
                : undefined,
          });
        }
      }
    );

    // Lore management endpoints
    app.get(
      "/api/lore",
      loreLimiter,
      asyncHandler(async (req: Request, res: Response) => {
        const { type } = req.query;
        const { getLoreByType } = await import("./loreService.js");
        // Embeddings are 1536 floats each and only used server-side
        const withoutEmbedding = ({ embedding: _embedding, ...rest }: any) => rest;

        if (type && typeof type === "string") {
          const lore = await getLoreByType(type);
          res.json({
            success: true,
            lore: lore.map(withoutEmbedding),
            type,
          });
        } else {
          const { getAllLore } = await import("./loreService.js");
          const allLore = await getAllLore();

          res.json({
            success: true,
            lore: allLore.map(withoutEmbedding),
          });
        }
      })
    );

    app.post(
      "/api/lore",
      loreLimiter,
      asyncHandler(async (req: Request, res: Response) => {
        // Lore is injected into every session's AI prompt, so only an admin may add it
        const adminToken = process.env.ADMIN_TOKEN;
        if (
          !adminToken ||
          !safeEqual(req.get("Authorization") || "", `Bearer ${adminToken}`)
        ) {
          return res.status(403).json({
            success: false,
            message: adminToken
              ? "Admin token required"
              : "Lore editing is disabled (set ADMIN_TOKEN to enable it)",
          });
        }

        const { type, title, content } = req.body ?? {};
        const tags = req.body?.tags ?? [];
        const isText = (v: unknown, max: number) =>
          typeof v === "string" && v.trim().length > 0 && v.length <= max;

        // Content must also fit the embedding model's input limit
        if (!isText(type, 40) || !isText(title, 200) || !isText(content, 4000)) {
          return res.status(400).json({
            success: false,
            message:
              "Type (max 40 characters), title (max 200) and content (max 4000) are required strings",
          });
        }
        if (!Array.isArray(tags) || tags.length > 20 || !tags.every((t) => isText(t, 40))) {
          return res.status(400).json({
            success: false,
            message: "Tags must be a list of at most 20 short strings",
          });
        }

        const { createLoreEntry } = await import("./loreService.js");
        const id = await createLoreEntry(type, title, content, tags);

        res.status(201).json({
          success: true,
          id,
          message: "Lore entry created successfully",
        });
      })
    );

    // Enhanced health check endpoint
    app.get("/api/health", async (req: Request, res: Response) => {
      try {
        // A real round trip: the startup connection promise stays resolved even if Redis goes down later
        let timer: NodeJS.Timeout | undefined;
        const redisStatus = await Promise.race([
          (async () => {
            await getClient().ping();
            return "connected";
          })(),
          new Promise<string>((resolve) => {
            timer = setTimeout(() => resolve("disconnected"), 2000);
          }),
        ])
          .catch(() => "disconnected")
          .finally(() => clearTimeout(timer));
        // Narratives reach players through the subscriber, so it must be up too
        const subscriberReady = getSubscriber().isReady;
        const healthy = redisStatus === "connected" && subscriberReady;

        res.status(healthy ? 200 : 503).json({
          status: healthy ? "healthy" : "unhealthy",
          timestamp: new Date().toISOString(),
          uptime: process.uptime(),
          redis: redisStatus,
          redisSubscriber: subscriberReady ? "connected" : "reconnecting",
          environment: process.env.NODE_ENV || "development",
          version: process.env.npm_package_version || "1.0.0",
        });
      } catch (error) {
        console.error("❌ Health check failed:", error);
        res.status(503).json({
          status: "unhealthy",
          timestamp: new Date().toISOString(),
          error:
            process.env.NODE_ENV === "development"
              ? (error as Error).message
              : "Health check failed",
        });
      }
    });

    // Cap concurrent sockets per client IP
    io.use((socket, next) => {
      const ip = socketIp(socket);
      const open = connectionsPerIp.get(ip) ?? 0;
      if (open >= MAX_CONNECTIONS_PER_IP) {
        return next(new Error("Too many connections from your address"));
      }
      connectionsPerIp.set(ip, open + 1);
      socket.on("disconnect", () => {
        const left = (connectionsPerIp.get(ip) ?? 1) - 1;
        if (left > 0) connectionsPerIp.set(ip, left);
        else connectionsPerIp.delete(ip);
      });
      next();
    });

    // Socket.io connection handling with comprehensive error handling
    io.on("connection", (socket) => {
      console.log(
        `🔌 Socket connected: ${socket.id} (not yet joined any session)`
      );

      socket.on("game:join", async (data: { sessionId: string; playerKey?: string }) => {
        try {
          if (typeof data?.sessionId !== "string" || !data.sessionId || data.sessionId.length > 64) {
            socket.emit("game:error", {
              message: "Session ID is required",
              timestamp: Date.now(),
            });
            return;
          }

          if (!(await allowJoin(socketIp(socket)))) {
            socket.emit("game:error", {
              message: "Too many joins from your address. Please wait a moment.",
              code: "RATE_LIMITED",
              timestamp: Date.now(),
            });
            return;
          }

          const playerId = playerIdFrom(socket, data.playerKey);
          console.log(
            `🎮 Player ${playerId} joining game session: ${data.sessionId}`
          );

          // Join the session in Redis
          const joined = await joinSession(data.sessionId, playerId);
          if (joined !== "ok") {
            socket.emit("game:error", {
              ...(joined === "full"
                ? { message: `This session is full (max ${MAX_PLAYERS_PER_SESSION} players)`, code: "SESSION_FULL" }
                : { message: "Session not found or inactive", code: "SESSION_NOT_FOUND" }),
              timestamp: Date.now(),
            });
            return;
          }
          // Switching sessions: leave the previous room and players set. Forget it first, so a
          // disconnect during this leave doesn't repeat it.
          const previous = socket.data.sessionId;
          if (previous && previous !== data.sessionId) {
            socket.leave(previous);
            socket.data.sessionId = undefined;
            await leaveUnlessStillHere(previous, socket.data.playerId ?? playerId);
          }

          // The tab closed while we were adding it, and its disconnect handler didn't know about
          // this session: take the player out here instead of leaving a ghost
          if (socket.disconnected) {
            if (socket.data.sessionId !== data.sessionId) {
              await leaveUnlessStillHere(data.sessionId, playerId);
            }
            return;
          }

          socket.join(data.sessionId);
          socket.data.sessionId = data.sessionId;
          socket.data.playerId = playerId;

          // Set up pub/sub for this session if not already done
          try {
            await setupSessionSubscriber(data.sessionId, io);
          } catch (error) {
            console.error("❌ Error setting up session subscriber:", error);
            socket.emit("game:error", {
              message: "Failed to setup game session",
              timestamp: Date.now(),
            });
            return;
          }

          const characters = await getCharacters(data.sessionId);
          socket.emit("game:joined", {
            sessionId: data.sessionId,
            playerId,
            history: await getSessionHistory(data.sessionId),
            quest: await getQuest(data.sessionId),
            scene: await getScene(data.sessionId),
            suggestions: await getSuggestions(data.sessionId),
            round: await getRoundStatus(data.sessionId),
            characters,
            character: characters[playerId] ?? null,
            classes: CLASSES,
            shop: SHOP_LIST,
            timestamp: Date.now(),
          });

          // Notify other players in the session (not on a repeat join)
          if (previous !== data.sessionId) {
            socket.to(data.sessionId).emit("game:player_joined", {
              playerId,
              name: characters[playerId]?.name,
              sessionId: data.sessionId,
              timestamp: Date.now(),
            });
          }
        } catch (error) {
          console.error("❌ Error in game:join:", error);
          socket.emit("game:error", {
            message: "Failed to join game session",
            timestamp: Date.now(),
          });
        }
      });

      socket.on("game:create_character", async (data: { name?: unknown; cls?: unknown }) => {
        const fail = (message: string, code: string) =>
          socket.emit("game:error", { message, code, timestamp: Date.now() });
        try {
          const { sessionId, playerId } = socket.data;
          if (!sessionId) return fail("Not joined to any session", "NOT_JOINED");
          if (!(await allowAction(socketIp(socket)))) {
            return fail("You're doing that too quickly. Please wait a moment.", "RATE_LIMITED");
          }
          const result = await createCharacter(sessionId, playerId, data?.name, data?.cls);
          if (!result.ok) return fail(result.error, result.code);

          const { character } = result;
          await markActive(sessionId, playerId);
          socket.emit("game:character_created", { character, timestamp: Date.now() });
          const text = `${character.name} the ${CLASSES[character.cls].label} joins the party.`;
          await logEvent(sessionId, "System", { action: "system", target: text });
          await publishUpdate(sessionId, { type: "party", characters: await getCharacters(sessionId, [playerId]) });
          await publishUpdate(sessionId, { type: "system", text });
        } catch (error) {
          console.error("❌ Error in game:create_character:", error);
          fail("Failed to create character. Please try again.", "CREATE_FAILED");
        }
      });

      socket.on("game:buy", (data: { itemId?: unknown }) => itemAction(socket, true, (c) => buyItem(c, data?.itemId)));
      socket.on("game:use_item", (data: { item?: unknown }) =>
        itemAction(socket, false, (c) =>
          // Only the potion is usable this way
          data?.item === POTION ? drinkPotion(c) : { ok: false, code: "ITEM_UNKNOWN", error: "You can't use that." }
        )
      );

      socket.on("game:command", async (data: { command: string }) => {
        try {
          const sessionId = socket.data.sessionId;
          if (!sessionId) {
            socket.emit("game:error", {
              message: "Not joined to any session",
              timestamp: Date.now(),
            });
            return;
          }

          const command =
            typeof data?.command === "string" ? data.command.trim() : "";
          if (!command) {
            socket.emit("game:error", {
              message: "Command cannot be empty",
              timestamp: Date.now(),
            });
            return;
          }
          if (command.length > MAX_COMMAND_LENGTH) {
            socket.emit("game:error", {
              message: `Command is too long (max ${MAX_COMMAND_LENGTH} characters)`,
              timestamp: Date.now(),
            });
            return;
          }

          // The session may have been deleted or expired since joining
          if (!(await sessionExists(sessionId))) {
            socket.leave(sessionId);
            socket.data.sessionId = undefined;
            socket.emit("game:error", {
              message: "This session no longer exists",
              code: "SESSION_NOT_FOUND",
              timestamp: Date.now(),
            });
            return;
          }

          console.log(
            `🎯 Received command from ${socket.id} in session ${sessionId}: ${command}`
          );

          if (!(await allowCommand(socketIp(socket)))) {
            socket.emit("game:error", {
              message: `You're sending commands too quickly (max ${COMMANDS_PER_MINUTE} per minute). Please wait a moment.`,
              code: "RATE_LIMITED",
              timestamp: Date.now(),
            });
            return;
          }

          // Only characters act; the creator is shown instead of the command box
          const character = await getCharacter(sessionId, socket.data.playerId);
          if (!character) {
            socket.emit("game:error", {
              message: "Create your character first",
              code: "NO_CHARACTER",
              timestamp: Date.now(),
            });
            return;
          }

          const refuse = (message: string, code: string) =>
            socket.emit("game:error", { message, code, timestamp: Date.now() });
          if ((await getQuest(sessionId))?.status !== "active") return refuse("The adventure is over.", "QUEST_OVER");
          if (isDown(character)) return refuse("You're unconscious. A teammate can help you back up.", "DOWNED");
          // Collected into the session's round; resolved again (and re-checked) when it closes
          await submitAction(sessionId, socket.data.playerId, command);
          // The narrative will be broadcast via pub/sub
        } catch (error) {
          console.error("❌ Error processing command:", error);
          socket.emit("game:error", {
            message: "Failed to process command. Please try again.",
            timestamp: Date.now(),
          });
        }
      });

      socket.on("disconnect", async (reason) => {
        const { sessionId, playerId } = socket.data;
        if (sessionId) {
          console.log(
            `🔌 Player ${playerId} disconnected from session: ${sessionId} - Reason: ${reason}`
          );
          try {
            await leaveUnlessStillHere(sessionId, playerId);
          } catch (error) {
            console.error("❌ Error leaving session:", error);
          }
        } else {
          console.log(
            `🔌 Socket disconnected: ${socket.id} (was not in any session) - Reason: ${reason}`
          );
        }
      });

      // Handle any other socket errors
      socket.on("error", (error) => {
        console.error(`❌ Socket error for ${socket.id}:`, error);
        socket.emit("game:error", {
          message: "A socket error occurred",
          timestamp: Date.now(),
        });
      });
    });

    // 404 handler - must be after all routes
    app.use((req: Request, res: Response) => {
      res.status(404).json({
        success: false,
        message: "Endpoint not found",
        path: req.path,
      });
    });

    // Error handling middleware - must be last
    app.use(errorHandler);

    // Start the server
    httpServer.listen(port, () => {
      console.log(`✅ Server listening on port ${port}`);
      console.log(
        `🌐 Health check available at http://localhost:${port}/api/health`
      );
    });

    // Graceful shutdown handling
    const gracefulShutdown = async (signal: string) => {
      console.log(`\n🛑 Received ${signal}, shutting down gracefully...`);

      try {
        // Close HTTP server
        httpServer.close(() => {
          console.log("✅ HTTP server closed");
        });

        // Close Socket.io
        io.close(() => {
          console.log("✅ Socket.io server closed");
        });

        // Clean up all session subscribers
        await cleanupAllSubscribers();

        // Close Redis connections
        const { redisManager } = await import("./redisClient.js");
        await redisManager.disconnect();

        console.log("✅ Redis connections closed");
        console.log("✅ Graceful shutdown completed");
        process.exit(0);
      } catch (error) {
        console.error("❌ Error during graceful shutdown:", error);
        process.exit(1);
      }
    };

    process.on("SIGINT", () => gracefulShutdown("SIGINT"));
    process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  } catch (error) {
    console.error("❌ Failed to start server:", error);
    process.exit(1);
  }
}

// Handle uncaught exceptions
process.on("uncaughtException", (error) => {
  console.error("❌ Uncaught Exception:", error);
  process.exit(1);
});

// Handle unhandled promise rejections
process.on("unhandledRejection", (reason, promise) => {
  console.error("❌ Unhandled Rejection at:", promise, "reason:", reason);
  process.exit(1);
});

startServer();
