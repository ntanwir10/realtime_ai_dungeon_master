// End-to-end tests: starts the real backend against Redis and a fake OpenAI server.
// Needs its own disposable Redis server with the JSON and search modules (Redis 8), on
// port 6380 by default so it never touches dev data on 6379:
//   docker run -d --name rtdm-tests-redis -p 6380:6379 redis:8.2.12-bookworm
// Override with TEST_REDIS_URL. Use a separate server, not a database number: node-redis 5.8
// ignores the /db part of the URL and search indexes are server-wide anyway. Setup clears
// the server's lore, search index and session index.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { createClient } from "redis";
import { io } from "socket.io-client";

const REDIS_URL = process.env.TEST_REDIS_URL || "redis://localhost:6380";
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
const ADMIN_TOKEN = "test-admin-token";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Fake OpenAI: free and deterministic. Chat replies echo the "story so far" from the prompt
// (so tests can see what history the DM got) and take 1.5s (so the one-call lock is testable).
let chatCalls = 0;
let promptsWithLore = 0;
const fakeOpenAI = http.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const json = JSON.parse(body || "{}");
    res.setHeader("Content-Type", "application/json");
    if (req.url.endsWith("/embeddings")) {
      const n = String(json.input ?? "").length;
      // Same size as text-embedding-3-small, so the vector index is exercised for real
      const embedding = Array.from({ length: 1536 }, (_, i) => ((n % (i + 2)) + 1) / 10);
      return res.end(JSON.stringify({ object: "list", data: [{ object: "embedding", index: 0, embedding }], model: "fake", usage: { prompt_tokens: 0, total_tokens: 0 } }));
    }
    if (req.url.endsWith("/chat/completions")) {
      chatCalls++;
      const prompt = json.messages?.[0]?.content ?? "";
      if (prompt.includes("RELEVANT WORLD KNOWLEDGE")) promptsWithLore++;
      const story = prompt.split("Story so far")[1]?.split(" now does:")[0] ?? "";
      const narrative = `The DM recalls: ${story.trim()}`;
      // Structured turn when asked for one: every turn moves the actor, costs 5 HP and gives a key
      const content = json.response_format
        ? JSON.stringify({ narrative, location: "The Dark Forest", hp_change: -5, items_gained: ["glowing red key"], items_lost: [] })
        : narrative;
      const reply = { id: "fake", object: "chat.completion", created: 0, model: "fake", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
      return setTimeout(() => res.end(JSON.stringify(reply)), 1500);
    }
    res.statusCode = 404;
    res.end("{}");
  });
});

let server;
let redis;
const sockets = [];

// Socket client that records everything it receives
async function connect() {
  const socket = io(BASE, { transports: ["websocket"], forceNew: true, reconnection: false });
  socket.inbox = [];
  socket.onAny((event, data) => socket.inbox.push({ event, data }));
  await new Promise((resolve, reject) => { socket.on("connect", resolve); socket.on("connect_error", reject); });
  sockets.push(socket);
  return socket;
}

async function waitFor(socket, event, predicate = () => true, ms = 10000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const i = socket.inbox.findIndex((m) => m.event === event && predicate(m.data));
    if (i >= 0) return socket.inbox.splice(i, 1)[0].data;
    await sleep(50);
  }
  throw new Error(`timed out waiting for ${event}`);
}

async function createSession() {
  const res = await fetch(`${BASE}/api/game`, { method: "POST" });
  assert.equal(res.status, 201);
  return res.json();
}

const newKey = () => `test-key-${Math.random().toString(36).slice(2)}-${Date.now()}`;

async function join(socket, sessionId, playerKey = newKey()) {
  socket.emit("game:join", { sessionId, playerKey });
  const joined = await waitFor(socket, "game:joined");
  socket.playerKey = playerKey;
  socket.playerId = joined.playerId;
  return joined;
}

before(async () => {
  await new Promise((resolve) => fakeOpenAI.listen(0, "127.0.0.1", resolve));
  redis = createClient({ url: REDIS_URL });
  await redis.connect();
  // Start from a clean slate in the test database: lore is re-created (with the fake
  // embeddings) and indexed when the backend starts
  const stale = [...(await redis.keys("ratelimit:*")), ...(await redis.keys("lore:*")), "games:active"];
  await redis.del(stale);
  await redis.ft.dropIndex("idx:lore").catch(() => {});

  server = spawn("node_modules/.bin/tsx", ["src/server.ts"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: {
      ...process.env,
      PORT: String(PORT),
      REDIS_URL,
      OPENAI_API_KEY: "sk-test-not-real",
      OPENAI_BASE_URL: `http://127.0.0.1:${fakeOpenAI.address().port}/v1`,
      ADMIN_TOKEN,
      NODE_ENV: "test",
    },
  });
  let output = "";
  server.stdout.on("data", (d) => (output += d));
  server.stderr.on("data", (d) => (output += d));
  for (let i = 0; i < 100 && !output.includes("Server listening"); i++) await sleep(200);
  assert.ok(output.includes("Server listening"), `backend did not start:\n${output}`);
});

after(async () => {
  sockets.forEach((s) => s.close());
  server?.kill("SIGTERM");
  await new Promise((resolve) => (server ? server.on("exit", resolve) : resolve()));
  await redis?.quit();
  fakeOpenAI.close();
});

let host, guest, session;

test("a turn is broadcast to every player with who acted", async () => {
  session = await createSession();
  assert.ok(session.ownerToken.length >= 32, "create returns an owner token");
  host = await connect();
  guest = await connect();
  await join(host, session.sessionId);
  await join(guest, session.sessionId);

  host.emit("game:command", { command: "My name is Zorblax. I pocket a glowing red key." });
  const command = await waitFor(guest, "game:update", (d) => d.type === "command");
  assert.equal(command.playerId, host.playerId);
  assert.notEqual(host.playerId, host.id, "player id is stable, not the socket id");
  assert.match(command.command, /Zorblax/);
  const narrative = await waitFor(guest, "game:update", (d) => d.type === "narrative");
  assert.equal(narrative.playerId, host.playerId);
  await waitFor(host, "game:update", (d) => d.type === "narrative");

  // World state: the DM's changes are applied to the acting player and broadcast
  const me = narrative.characters[host.playerId];
  assert.deepEqual(me, { location: "The Dark Forest", hp: 95, inventory: ["glowing red key"] });
  assert.equal(narrative.characters[guest.playerId].hp, 100, "other players are unchanged");
  const stored = JSON.parse(await redis.hGet(`game:${session.sessionId}:characters`, host.playerId));
  assert.deepEqual(stored, me);
});

test("reconnecting with the same key keeps your player id and character", async () => {
  const again = await connect();
  const joined = await join(again, session.sessionId, host.playerKey);
  assert.equal(joined.playerId, host.playerId);
  assert.equal(joined.characters[host.playerId].hp, 95);
  again.close();
  await sleep(300);
  assert.equal(await redis.sIsMember(`game:${session.sessionId}:players`, host.playerId), 1, "closing a second tab doesn't remove the player");
});

test("the DM is given earlier turns", async () => {
  guest.emit("game:command", { command: "Who just spoke?" });
  const narrative = await waitFor(guest, "game:update", (d) => d.type === "narrative");
  assert.match(narrative.narrative, /Zorblax/, "history with the first turn reached the prompt");
  assert.ok(promptsWithLore >= 2, "relevant lore from the vector index reached the prompt");
  assert.doesNotMatch(narrative.narrative, /^DM:/);
});

test("late joiners get the history, and session keys expire", async () => {
  const late = await connect();
  const joined = await join(late, session.sessionId);
  assert.equal(joined.history.length, 4);
  assert.equal(joined.history[0].playerId, host.playerId, "history uses stable player ids");
  assert.ok(joined.history.some((h) => h.playerId === "DM" && h.action === "narrative"));
  assert.ok((await redis.ttl(`game:${session.sessionId}:state`)) > 0);
  late.close();
});

test("invalid commands are rejected without an AI call", async () => {
  const before = chatCalls;
  for (const command of ["   ", { not: "text" }, "x".repeat(501)]) {
    host.emit("game:command", { command });
    await waitFor(host, "game:error");
  }
  assert.equal(chatCalls, before);
});

test("one AI call per session at a time, and a per-IP command budget", async () => {
  const before = chatCalls;
  host.inbox.length = 0; // drop replies from earlier turns so we wait for the burst's own
  for (let i = 0; i < 25; i++) host.emit("game:command", { command: `burst ${i}` });
  await waitFor(host, "game:update", (d) => d.type === "narrative");
  await sleep(300);
  const codes = host.inbox.filter((m) => m.event === "game:error").map((m) => m.data.code);
  assert.equal(chatCalls - before, 1, "only one AI call for the whole burst");
  assert.ok(codes.includes("DM_BUSY"));
  assert.ok(codes.includes("RATE_LIMITED"));
  host.inbox.length = 0;
});

test("switching sessions leaves the old room and player list", async () => {
  const other = await createSession();
  const mover = await connect();
  await join(mover, session.sessionId);
  await join(mover, other.sessionId);
  await redis.publish(`game:${session.sessionId}:updates`, JSON.stringify({ type: "narrative", narrative: "old-room-probe" }));
  await sleep(500);
  assert.ok(!mover.inbox.some((m) => m.data?.narrative === "old-room-probe"));
  assert.equal(await redis.sIsMember(`game:${session.sessionId}:players`, mover.playerId), 0);
  mover.close();
});

test("only the owner can delete; players are told and later commands refused", async () => {
  const listed = async () => (await (await fetch(`${BASE}/api/sessions`)).json()).sessions.map((x) => x.sessionId);
  assert.ok((await listed()).includes(session.sessionId), "the session is listed");
  const del = (token) => fetch(`${BASE}/api/sessions/${session.sessionId}`, { method: "DELETE", headers: token ? { "X-Owner-Token": token } : {} });
  assert.equal((await del()).status, 403);
  assert.equal((await del("wrong-token")).status, 403);
  assert.equal((await del(session.ownerToken)).status, 200);
  await waitFor(guest, "game:session_deleted");
  assert.ok(!(await listed()).includes(session.sessionId), "and no longer listed after delete");

  host.inbox.length = 0;
  host.emit("game:command", { command: "Anyone there?" });
  assert.equal((await waitFor(host, "game:error")).code, "SESSION_NOT_FOUND");
  await sleep(300);
  assert.equal(await redis.exists(`game:${session.sessionId}:events`), 0, "no orphan keys");
});

test("lore: POST needs the admin token, GET hides embeddings", async () => {
  const post = (auth) => fetch(`${BASE}/api/lore`, { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify({ type: "item", title: "Test Pebble", content: "A pebble from the test suite.", tags: ["test"] }) });
  assert.equal((await post()).status, 403);
  assert.equal((await post("Bearer wrong")).status, 403);
  const created = await post(`Bearer ${ADMIN_TOKEN}`);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const res = await fetch(`${BASE}/api/lore`);
  assert.equal(res.status, 200);
  const all = await res.text();
  assert.match(all, /Test Pebble/);
  assert.doesNotMatch(all, /embedding/);
  await redis.del(`lore:${id}`);
  await redis.sRem("lore:type:item", id);
  await redis.sRem("lore:tag:test", id);
});

test("malformed JSON is a 400 and health reports both Redis connections", async () => {
  const bad = await fetch(`${BASE}/api/game`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{bad" });
  assert.equal(bad.status, 400);
  const big = await fetch(`${BASE}/api/lore`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: "x".repeat(200_000) }) });
  assert.equal(big.status, 413);
  const health = await (await fetch(`${BASE}/api/health`)).json();
  assert.equal(health.status, "healthy");
  assert.equal(health.redisSubscriber, "connected");
});

test("each IP is capped at 20 sockets", async () => {
  sockets.forEach((s) => s.close());
  await sleep(300);
  let refused = 0;
  for (let i = 0; i < 22; i++) await connect().catch(() => refused++);
  assert.equal(refused, 2);
});
