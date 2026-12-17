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

// Fake OpenAI: free and deterministic. It answers by schema name: dm_checks (the referee) and
// dm_turn (the narrator, whose replies echo the "story so far" from the prompt so tests can see
// what history the DM got, and take 1.5s so the one-round lock is testable).
let chatCalls = 0;
let summaryCalls = 0;
let promptsWithLore = 0;
const lastPrompts = {}; // schema name -> the last prompt (system and user text) it received
const lastMaxTokens = {}; // schema name -> the max_tokens it asked for
let stuttered = false; // "stutter": the referee's first reply is cut off, its retry isn't
// "gate": the narrate stream stalls before its last chunk until the test opens the gate
let gateHit = () => {};
let gateOpen = null;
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
      const prompt = (json.messages ?? []).map((m) => m.content).join("\n");
      const schemaName = json.response_format?.json_schema?.name;
      if (schemaName === "dm_summary") {
        // Counted apart from chatCalls: summaries run in the background, after a round
        summaryCalls++;
        lastPrompts.dm_summary = prompt;
        if (prompt.includes("fail summary")) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: { message: "boom" } }));
        }
        const n = (prompt.split("Recent events:\n")[1] ?? "").split("\n").filter(Boolean).length;
        const content = JSON.stringify({ summary: `Recap: ${n} events` });
        return res.end(JSON.stringify({ id: "fake", object: "chat.completion", created: 0, model: "fake", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } }));
      }
      chatCalls++;
      if (prompt.includes("RELEVANT WORLD KNOWLEDGE")) promptsWithLore++;
      const props = json.response_format?.json_schema?.schema?.properties;
      if (schemaName) lastPrompts[schemaName] = prompt;
      // Only the actions decide what the fake does (the rules text mentions "looking" and "impossible")
      const actions = prompt.split("Actions")[1] ?? "";
      let content = `The DM recalls: ${prompt.split("Story so far:")[1]?.split("\n\nActions this round")[0]?.trim() ?? ""}`;
      let finish = "stop";
      if (schemaName === "dm_checks") {
        const labels = props.checks.items.properties.player.enum;
        // An attack targets the first living enemy offered by the schema
        const foe = props.checks.items.properties.target.enum.find((id) => id !== "none") ?? "none";
        const check = /look/.test(actions)
          ? { stat: "none", dc: 10, target: "none" }
          : /impossible/.test(actions)
          ? { stat: "dex", dc: 30, target: "none" }
          : /hard/.test(actions)
          ? { stat: "str", dc: 12, target: "none" }
          : /attack/.test(actions)
          ? { stat: "str", dc: 10, target: foe }
          : { stat: "str", dc: 10, target: "none" };
        // "omit": the referee skips the first acting player
        content = JSON.stringify({ checks: (/omit/.test(actions) ? labels.slice(1) : labels).map((player) => ({ player, ...check, reason: "Testing" })) });
        lastMaxTokens.dm_checks = json.max_tokens;
        // "garbled": every referee reply is cut off at max_tokens; "stutter": only the first one
        if (/garbled/.test(actions) || (/stutter/.test(actions) && !stuttered && (stuttered = true))) {
          content = content.slice(0, 20);
          finish = "length";
        }
      } else if (schemaName === "dm_turn") {
        // "explode": the narrate call fails after the dice were rolled
        if (/explode/.test(actions)) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: { message: "boom" } }));
        }
        const labels = props.changes.items.properties.player.enum;
        const narrative = content;
        // An action that mentions rambling gets a reply cut off mid-JSON, as at max_tokens
        // ...and one that drops something loses a key instead of gaining one
        const drop = /does: "[^"]*drop/.test(actions);
        const change = (player, extra) => ({ player, location: null, hp_change: 0, items_gained: [], items_lost: [], gold_change: 0, ...extra });
        const changes = [
          change(labels[0], {
            location: "The Dark Forest",
            hp_change: /smite/.test(actions) ? -50 : -5,
            items_gained: /hoard/.test(actions) ? ["a", "b", "c", "d", "e"] : drop ? [] : ["glowing red key"],
            items_lost: drop ? ["glowing red key"] : [],
            gold_change: /loot/.test(actions) ? 99 : 0,
          }),
        ];
        if (/hurt my friend/.test(actions)) changes.push(change(labels[1], { hp_change: -3 }));
        content = /does: "[^"]*ramble/.test(actions)
          ? '{"narrative": "And so the tale goes on and on'
          : /does: "[^"]*mute/.test(actions)
          ? JSON.stringify({ changes: [], quest_complete: false }) // whole JSON, but no narrative
          : JSON.stringify({
              narrative,
              changes,
              quest_complete: /complete the quest/.test(actions),
              new_enemies: /ambush/.test(actions) ? [{ name: "Goblin", hp: 8 }, { name: "Ogre", hp: 99 }] : [],
              enemies_gone: /flee/.test(actions) ? props.enemies_gone.items.enum.filter((id) => id !== "none") : [],
              suggestions: /suggest-mess/.test(actions) ? ["  Look\n around  ", "x".repeat(100), "", "Fourth", "Fifth"] : ["Search the room", "Talk to the stranger", "Check the door"],
            });
      }
      const reply = { id: "fake", object: "chat.completion", created: 0, model: "fake", choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", content } }], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
      if (schemaName === "dm_turn" && json.stream) {
        // Server-sent events: the JSON arrives in 8 pieces, 100 ms apart, after 700 ms (1.5 s in all, as before)
        res.setHeader("Content-Type", "text/event-stream");
        const size = Math.ceil(content.length / 8);
        const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({ id: "fake", object: "chat.completion.chunk", created: 0, model: "fake", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
        return setTimeout(async () => {
          for (let i = 0; i < content.length; i += size) {
            res.write(chunk({ content: content.slice(i, i + size) }));
            await sleep(100);
          }
          if (/gate/.test(actions) && gateOpen) {
            gateHit();
            await gateOpen;
          }
          res.write(chunk({}, "stop"));
          res.end("data: [DONE]\n\n");
        }, 700);
      }
      return setTimeout(() => res.end(JSON.stringify(reply)), schemaName === "dm_turn" ? 1500 : 0);
    }
    res.statusCode = 404;
    res.end("{}");
  });
});

let server;
let redis;
let backendOutput = ""; // everything the backend logs, for tests that check recovery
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

async function createSession(body) {
  const res = await fetch(`${BASE}/api/game`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { method: "POST" });
  assert.equal(res.status, 201);
  return res.json();
}

// Reset one kind of per-IP socket budget (all tests share 127.0.0.1)
async function clearLimit(kind) {
  const keys = await redis.keys(`ratelimit:${kind}:*`);
  if (keys.length) await redis.del(keys);
}

const newKey = () => `test-key-${Math.random().toString(36).slice(2)}-${Date.now()}`;

// Creates the player's character and waits for it (a fighter named after the key unless told otherwise)
async function createChar(socket, name = `P${socket.playerKey.replace(/\W/g, "").slice(7, 17)}`, cls = "fighter") {
  socket.emit("game:create_character", { name, cls });
  return (await waitFor(socket, "game:character_created")).character;
}

// Joins and, unless { create: false }, makes a character (a returning player already has one)
async function join(socket, sessionId, playerKey = newKey(), { create = true } = {}) {
  socket.emit("game:join", { sessionId, playerKey });
  const joined = await waitFor(socket, "game:joined");
  socket.playerKey = playerKey;
  socket.playerId = joined.playerId;
  if (create && !joined.character) joined.character = await createChar(socket);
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
      TEST_D20: "15",
      ROUND_WINDOW_MS: "1500",
      SESSION_CREATE_LIMIT: "1000",
      SUMMARY_EVERY: "2",
      DEFEAT_GRACE_MS: "500",
    },
  });
  server.stdout.on("data", (d) => (backendOutput += d));
  server.stderr.on("data", (d) => (backendOutput += d));
  for (let i = 0; i < 100 && !backendOutput.includes("Server listening"); i++) await sleep(200);
  assert.ok(backendOutput.includes("Server listening"), `backend did not start:\n${backendOutput}`);
});

after(async () => {
  sockets.forEach((s) => s.close());
  // If the backend already exited (it failed to start), "exit" won't fire again
  const running = server && server.exitCode === null && server.signalCode === null;
  server?.kill("SIGTERM");
  if (running) await new Promise((resolve) => server.on("exit", resolve));
  await redis?.quit();
  fakeOpenAI.close();
});

let host, guest, session;

test("a turn is broadcast to every player with who acted", async () => {
  session = await createSession();
  assert.ok(session.ownerToken.length >= 32, "create returns an owner token");
  host = await connect();
  guest = await connect();
  host.character = (await join(host, session.sessionId)).character;
  await join(guest, session.sessionId);

  host.emit("game:command", { command: "My name is Zorblax. I pocket a glowing red key." });
  const command = await waitFor(guest, "game:update", (d) => d.type === "command");
  assert.equal(command.playerId, host.playerId);
  assert.equal(command.name, (await redis.hGet(`game:${session.sessionId}:characters`, host.playerId)).match(/"name":"([^"]+)"/)[1]);
  assert.notEqual(host.playerId, host.id, "player id is stable, not the socket id");
  assert.match(command.command, /Zorblax/);
  const narrative = await waitFor(guest, "game:update", (d) => d.type === "narrative");
  await waitFor(host, "game:update", (d) => d.type === "narrative");

  // World state: the DM's changes are applied to the acting player and broadcast
  const me = narrative.characters[host.playerId];
  assert.equal(me.cls, "fighter");
  assert.equal(me.location, "The Dark Forest");
  assert.equal(me.hp, 25, "a fighter starts at 30 HP and the fake DM takes 5");
  assert.deepEqual(me.inventory, ["Longsword", "Shield", "Healing Potion", "glowing red key"]);
  assert.equal(narrative.characters[guest.playerId].hp, 30, "other players are unchanged");
  const stored = JSON.parse(await redis.hGet(`game:${session.sessionId}:characters`, host.playerId));
  assert.deepEqual(stored, me);
});

test("reconnecting with the same key keeps your player id and character", async () => {
  const again = await connect();
  const joined = await join(again, session.sessionId, host.playerKey);
  assert.equal(joined.playerId, host.playerId);
  assert.equal(joined.characters[host.playerId].hp, 25);
  assert.equal(joined.character.name, joined.characters[host.playerId].name, "joined carries your own character");
  assert.ok(joined.classes.fighter && joined.classes.rogue && joined.classes.mage, "joined carries the class list");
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
  assert.equal(joined.history.length, 9, "the opening, two joins, a command, its roll and the reply");
  const first = joined.history.find((h) => h.action === "command");
  assert.equal(first.playerId, host.playerId, "history uses stable player ids");
  assert.equal(first.name, host.character.name, "and carries the character name");
  assert.equal(joined.history.filter((h) => h.action === "system").length, 2);
  assert.ok(joined.history.some((h) => h.playerId === "DM" && h.action === "narrative"));
  assert.equal(joined.history.filter((h) => h.action === "rolls").length, 2);
  assert.ok((await redis.ttl(`game:${session.sessionId}:state`)) > 0);
  assert.ok((await redis.ttl(`game:${session.sessionId}:scene`)) > 0, "the scene expires with the session");
  late.close();
});

test("character creation refuses bad names and classes, duplicates and a second character", async () => {
  await clearLimit("actions");
  const fresh = await createSession();
  const [a, b] = [await connect(), await connect()];
  await join(a, fresh.sessionId, undefined, { create: false });
  await join(b, fresh.sessionId, undefined, { create: false });
  const refuse = async (socket, payload) => {
    socket.emit("game:create_character", payload);
    return (await waitFor(socket, "game:error")).code;
  };
  for (const name of ["DM", "system", "  YOU ", "a<b>", "", "   ", "x".repeat(25), 42, null]) {
    assert.equal(await refuse(a, { name, cls: "fighter" }), "NAME_INVALID", JSON.stringify(name));
  }
  for (const cls of ["paladin", "toString", undefined, 7]) {
    assert.equal(await refuse(a, { name: "Aria", cls }), "CLASS_INVALID", JSON.stringify(cls));
  }
  assert.equal(await redis.hLen(`game:${fresh.sessionId}:characters`), 0, "refused attempts store nothing");

  a.emit("game:create_character", { name: "  Aria   Vale ", cls: "mage" });
  const { character } = await waitFor(a, "game:character_created");
  assert.equal(character.name, "Aria Vale", "whitespace is collapsed");
  assert.equal(character.hp, 20);
  assert.equal(character.gold, 10);
  const party = await waitFor(b, "game:update", (d) => d.type === "party");
  assert.equal(party.characters[a.playerId].name, "Aria Vale");
  assert.match((await waitFor(b, "game:update", (d) => d.type === "system")).text, /Aria Vale the Mage joins the party/);
  assert.equal(await redis.ttl(`game:${fresh.sessionId}:names`) > 0, true, "the names key expires with the session");

  assert.equal(await refuse(b, { name: "aria  vale", cls: "rogue" }), "NAME_TAKEN", "names are unique ignoring case");
  assert.equal(await refuse(a, { name: "Someone Else", cls: "fighter" }), "HAS_CHARACTER", "one character per player");
  assert.equal((await redis.hGet(`game:${fresh.sessionId}:characters`, a.playerId)).includes("Aria Vale"), true);

  // Both players race for one name: exactly one wins
  const c = await connect();
  const d = await connect();
  await join(c, fresh.sessionId, undefined, { create: false });
  await join(d, fresh.sessionId, undefined, { create: false });
  for (const s of [c, d]) s.emit("game:create_character", { name: "Bram", cls: "rogue" });
  const outcomes = await Promise.all([c, d].map(async (s) => {
    for (let i = 0; i < 100; i++) {
      const m = s.inbox.find((x) => x.event === "game:character_created" || x.event === "game:error");
      if (m) return m.event === "game:character_created" ? "created" : m.data.code;
      await sleep(50);
    }
  }));
  assert.deepEqual(outcomes.sort(), ["NAME_TAKEN", "created"]);

  // A character in the old format (no name) counts as none
  const old = await connect();
  old.playerKey = newKey();
  old.emit("game:join", { sessionId: fresh.sessionId, playerKey: old.playerKey });
  old.playerId = (await waitFor(old, "game:joined")).playerId;
  await redis.hSet(`game:${fresh.sessionId}:characters`, old.playerId, JSON.stringify({ location: "x", hp: 100, inventory: [] }));
  old.emit("game:join", { sessionId: fresh.sessionId, playerKey: old.playerKey });
  assert.equal((await waitFor(old, "game:joined")).character, null);
  assert.equal((await createChar(old, "Oldtimer")).name, "Oldtimer");
  [a, b, c, d, old].forEach((s) => s.close());
});

test("a command without a character is refused before any AI call; names reach the prompt history", async () => {
  await clearLimit("actions");
  const fresh = await createSession();
  const a = await connect();
  const b = await connect();
  await join(a, fresh.sessionId, undefined, { create: false });
  await join(b, fresh.sessionId);
  const calls = chatCalls;
  a.emit("game:command", { command: "I attack the air" });
  assert.equal((await waitFor(a, "game:error")).code, "NO_CHARACTER");
  await sleep(200);
  assert.equal(chatCalls, calls);

  await createChar(a, "Aria", "rogue");
  a.emit("game:command", { command: "I wave" });
  await waitFor(b, "game:update", (d) => d.type === "narrative");
  b.emit("game:command", { command: "I nod" });
  const narrative = await waitFor(b, "game:update", (d) => d.type === "narrative");
  assert.match(narrative.narrative, /Aria: I wave/, "history lines use the character name");
  assert.doesNotMatch(narrative.narrative, /Player [0-9a-f]{4}/);
  assert.equal(chatCalls - calls, 4, "a referee call and a narrate call per action");
  a.close();
  b.close();
});

test("a summary is stored every SUMMARY_EVERY rounds, reaches the prompt and joiners; a failed one keeps the old one", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const key = `game:${sessionId}:state`;
  const s = await connect();
  await join(s, sessionId);
  await say(s, "I look at the door");
  assert.equal(await redis.hGet(key, "summary"), "");
  assert.equal(await redis.hGet(key, "rounds_since_summary"), "1");
  await say(s, "I knock on the door");
  for (let i = 0; i < 50 && !(await redis.hGet(key, "summary")); i++) await sleep(100);
  assert.match(await redis.hGet(key, "summary"), /^Recap: \d+ events$/);
  assert.equal(await redis.hGet(key, "rounds_since_summary"), "0");
  assert.match(lastPrompts.dm_summary, /The quest: The Missing Merchant/);
  assert.match(lastPrompts.dm_summary, /I knock on the door/);
  assert.match(lastPrompts.dm_summary, /I look at the door/, "the block's first round reaches the summary too");
  const stored = await redis.hGet(key, "summary");

  const third = await say(s, "I look around");
  assert.equal(third.quest.summary, stored, "players get the summary with the quest");
  assert.match(lastPrompts.dm_turn, new RegExp(`Summary of the adventure so far: ${stored}\\n\\nStory so far:`));
  const late = await connect();
  assert.equal((await join(late, sessionId, undefined, { create: false })).quest.summary, stored);

  // The next summary call fails: the old summary stays, the counter keeps counting, the backend lives
  const before = summaryCalls;
  await say(s, "I fail summary on purpose");
  for (let i = 0; i < 50 && summaryCalls === before; i++) await sleep(100);
  await sleep(300);
  // Player lines only: the fake DM's narration echoes the whole story, old actions included
  const playerLines = lastPrompts.dm_summary.split("Recent events:\n")[1].split("\n").filter((l) => !l.startsWith("DM:"));
  assert.ok(playerLines.some((l) => /: I look around$/.test(l)), "events since the last summary are read");
  assert.ok(!playerLines.some((l) => /: I knock on the door$/.test(l)), "already-summarized events aren't read again");
  assert.equal(await redis.hGet(key, "summary"), stored);
  assert.equal(await redis.hGet(key, "rounds_since_summary"), "2");
  const after = await say(s, "I look again");
  assert.equal(after.quest.summary, stored);
  assert.equal((await fetch(`${BASE}/api/sessions`)).status, 200, "the backend is still up");
  s.close();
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

test("commands sent while a round resolves wait for the next round; a per-IP command budget", async () => {
  await clearLimit("commands");
  const { sessionId } = await createSession();
  const a = await connect();
  await join(a, sessionId);
  const before = chatCalls;
  a.emit("game:command", { command: "burst first" });
  await waitFor(a, "game:update", (d) => d.type === "round" && d.resolving);
  for (let i = 0; i < 24; i++) a.emit("game:command", { command: `burst ${i}` });
  await waitFor(a, "game:update", (d) => d.type === "narrative");
  await waitFor(a, "game:update", (d) => d.type === "narrative");
  await sleep(300);
  const codes = a.inbox.filter((m) => m.event === "game:error").map((m) => m.data.code);
  assert.equal(chatCalls - before, 4, "two rounds (a referee and a narrate call each): the burst waited, it wasn't refused");
  assert.equal((lastPrompts.dm_checks.split("Actions:")[1].match(/does:/g) ?? []).length, 1, "queued commands share one round, one action per player");
  assert.ok(!codes.includes("DM_BUSY"));
  assert.ok(codes.includes("RATE_LIMITED"));
  a.close();
});

// Two players with characters in a session of their own
async function duo() {
  await clearLimit("commands");
  const created = await createSession();
  const [a, b] = [await connect(), await connect()];
  await join(a, created.sessionId);
  await join(b, created.sessionId);
  return { ...created, a, b };
}
const roundUpdate = (socket, predicate) => waitFor(socket, "game:update", (d) => d.type === "round" && predicate(d));

test("a round waits for the other active players, takes the latest action, and idle players aren't waited on", async () => {
  const { a, b } = await duo();
  const calls = chatCalls;
  a.emit("game:command", { command: "I wave" });
  const waiting = await roundUpdate(b, (d) => d.waitingOn.length === 1);
  assert.equal(waiting.waitingOn[0].playerId, b.playerId);
  assert.equal(waiting.actions[0].text, "I wave");
  assert.equal(waiting.actions[0].playerId, a.playerId);
  assert.ok(waiting.deadline > Date.now(), "the status carries a deadline");
  a.emit("game:command", { command: "I nod" });
  await roundUpdate(b, (d) => d.actions[0]?.text === "I nod");
  await sleep(300);
  assert.equal(chatCalls, calls, "no AI call while the round is open");

  // B completes the round: both actions, one referee call and one narrate call
  b.emit("game:command", { command: "I cheer" });
  await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.equal(chatCalls - calls, 2);
  const actions = lastPrompts.dm_checks.split("Actions:")[1];
  assert.match(actions, /P1 .* does: "I nod"/);
  assert.match(actions, /P2 .* does: "I cheer"/);
  assert.doesNotMatch(actions, /I wave/, "the replaced action is gone");
  const done = await roundUpdate(a, (d) => !d.resolving && !d.actions.length);
  assert.equal(done.deadline, null);

  // B doesn't act: the window closes and the round runs with A alone
  a.inbox.length = 0;
  a.emit("game:command", { command: "I wave" });
  await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.doesNotMatch(lastPrompts.dm_checks.split("Actions:")[1], /\bP2 /, "no second actor (label, not a name fragment)");

  // B sat that round out, so A's next action doesn't wait for them
  const sent = Date.now();
  a.emit("game:command", { command: "I wave again" });
  await waitFor(a, "game:update", (d) => d.type === "command");
  assert.ok(Date.now() - sent < 1000, "resolved at once");
  await waitFor(a, "game:update", (d) => d.type === "narrative");
  a.close();
  b.close();
});

test("a player leaving unblocks the round that was waiting on them", async () => {
  const { a, b } = await duo();
  a.emit("game:command", { command: "I wave" });
  await roundUpdate(a, (d) => d.waitingOn.length === 1);
  const left = Date.now();
  b.close();
  await waitFor(a, "game:update", (d) => d.type === "command");
  assert.ok(Date.now() - left < 1000, "resolved without waiting for the window");
  await waitFor(a, "game:update", (d) => d.type === "narrative");
  a.close();
});

test("deleting a session clears its pending round", async () => {
  const { sessionId, ownerToken, a, b } = await duo();
  const calls = chatCalls;
  a.emit("game:command", { command: "I wave" });
  await roundUpdate(a, (d) => d.waitingOn.length === 1);
  const res = await fetch(`${BASE}/api/sessions/${sessionId}`, { method: "DELETE", headers: { "X-Owner-Token": ownerToken } });
  assert.equal(res.status, 200);
  await sleep(2200); // past the 1.5s window
  assert.equal(chatCalls, calls, "no AI call for the deleted session");
  assert.equal(await redis.exists(`game:${sessionId}:events`), 0, "no orphan keys");
  assert.equal((await fetch(`${BASE}/api/health`)).status, 200, "the backend is still up");
  a.close();
  b.close();
});

test("a queued action from a player who went down is dropped at resolution", async () => {
  const setHp = async (sessionId, id, hp) => {
    const raw = JSON.parse(await redis.hGet(`game:${sessionId}:characters`, id));
    await redis.hSet(`game:${sessionId}:characters`, id, JSON.stringify({ ...raw, hp }));
  };
  let { sessionId, a, b } = await duo();
  a.emit("game:command", { command: "I wave" });
  await roundUpdate(b, (d) => d.actions.length === 1);
  await setHp(sessionId, a.playerId, 0);
  b.emit("game:command", { command: "I cheer" });
  await waitFor(b, "game:update", (d) => d.type === "narrative");
  assert.doesNotMatch(lastPrompts.dm_checks.split("Actions:")[1], /I wave/, "A's action was dropped");
  assert.match(lastPrompts.dm_checks.split("Actions:")[1], /I cheer/);
  a.close();
  b.close();

  // Nobody left to act: the window closes without an AI call
  ({ sessionId, a, b } = await duo());
  const calls = chatCalls;
  a.emit("game:command", { command: "I wave" });
  await roundUpdate(b, (d) => d.actions.length === 1);
  await setHp(sessionId, a.playerId, 0);
  await sleep(2000);
  assert.equal(chatCalls, calls);
  a.close();
  b.close();
});

test("losing an item removes one copy, not every copy", async () => {
  await clearLimit("commands"); // the burst used this IP's budget
  const key = `game:${session.sessionId}:characters`;
  // Two copies of the key, set directly so this test doesn't depend on earlier rounds
  const me = JSON.parse(await redis.hGet(key, host.playerId));
  await redis.hSet(key, host.playerId, JSON.stringify({ ...me, inventory: [...me.inventory.slice(0, 3), "glowing red key", "glowing red key"] }));
  host.emit("game:command", { command: "I drop a key" });
  const narrative = await waitFor(host, "game:update", (d) => d.type === "narrative");
  assert.deepEqual(narrative.characters[host.playerId].inventory.slice(3), ["glowing red key"]);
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
  assert.equal(await redis.exists(`game:${session.sessionId}:scene`), 0, "the scene goes with the session");
});

test("lore: POST needs the admin token, GET hides embeddings", async () => {
  const post = (auth) => fetch(`${BASE}/api/lore`, { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify({ type: "item", title: "Test Pebble", content: "A pebble from the test suite.", tags: ["test"] }) });
  assert.equal((await post()).status, 403);
  assert.equal((await post("Bearer wrong")).status, 403);
  const created = await post(`Bearer ${ADMIN_TOKEN}`);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const bad = (body) => fetch(`${BASE}/api/lore`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${ADMIN_TOKEN}` }, body: JSON.stringify({ type: "item", title: "Bad", content: "x", ...body }) });
  assert.equal((await bad({ tags: "abc" })).status, 400, "tags must be a list");
  assert.equal((await bad({ content: "x".repeat(4001) })).status, 400, "content is capped");
  assert.equal((await bad({ title: { not: "text" } })).status, 400, "fields must be strings");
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

let pair;

test("players who join at the same moment get each update once", async () => {
  const fresh = await createSession();
  pair = [await connect(), await connect()];
  for (const s of pair) {
    s.playerKey = newKey();
    s.emit("game:join", { sessionId: fresh.sessionId, playerKey: s.playerKey });
  }
  for (const s of pair) s.playerId = (await waitFor(s, "game:joined")).playerId;
  for (const s of pair) await createChar(s);
  pair.sessionId = fresh.sessionId;
  await redis.publish(`game:${fresh.sessionId}:updates`, JSON.stringify({ type: "narrative", narrative: "once-probe" }));
  await sleep(500);
  for (const s of pair) assert.equal(s.inbox.filter((m) => m.data?.narrative === "once-probe").length, 1);
});

test("dice: the server rolls before the story, and the roll is final", async () => {
  await clearLimit("commands");
  const [a, b] = pair; // fresh fighters (30 HP) in a session of their own
  const stored = async (id) => JSON.parse(await redis.hGet(`game:${pair.sessionId}:characters`, id));
  // Runs one command; the rolls update (null if none) must already be in the inbox when the story arrives
  const turn = async (command) => {
    a.inbox.length = 0;
    a.emit("game:command", { command });
    const narrative = await waitFor(a, "game:update", (d) => d.type === "narrative");
    const i = a.inbox.findIndex((m) => m.data?.type === "rolls");
    return { rolls: i >= 0 ? a.inbox.splice(i, 1)[0].data : null, narrative };
  };

  // Clamps: -50 is -10, and 5 items gained is 2
  let r = await turn("I smite the idol");
  assert.equal(r.narrative.characters[a.playerId].hp, 20, "-50 is capped at -10 (a fighter has 30)");
  r = await turn("I hoard everything");
  assert.equal(r.narrative.characters[a.playerId].inventory.length, 3 + 1 + 2, "5 items offered, 2 kept");

  // A change for a teammate affects the teammate
  r = await turn("I hurt my friend");
  assert.equal(r.narrative.characters[b.playerId].hp, 27);
  assert.equal(r.narrative.characters[a.playerId].hp, 10);
  assert.equal((await stored(b.playerId)).hp, 27, "and it is saved");

  // A roll arrives first, with the right numbers, and the narrate prompt carries it
  a.inbox.length = 0;
  a.emit("game:command", { command: "I push the heavy door" });
  const rolled = await waitFor(a, "game:update", (d) => d.type === "rolls");
  assert.ok(!a.inbox.some((m) => m.data?.type === "narrative"), "the roll is shown before the story");
  assert.equal(rolled.rolls.length, 1);
  assert.deepEqual(
    { ...rolled.rolls[0], name: undefined },
    { playerId: a.playerId, name: undefined, stat: "str", dc: 10, d20: 15, bonus: 3, total: 18, success: true, reason: "Testing", target: null, hit: false, crit: false, damage: 0, defeated: false }
  );
  assert.equal(rolled.rolls[0].name, (await stored(a.playerId)).name);
  const story = await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.deepEqual(story.rolls, rolled.rolls);
  assert.match(lastPrompts.dm_turn, /STR check: 15 \+ 3 = 18 vs DC 10 → SUCCESS/);
  // Every round costs 5 HP, so heal before the character drops to 0 and can't act
  await redis.hSet(`game:${pair.sessionId}:characters`, a.playerId, JSON.stringify({ ...(await stored(a.playerId)), hp: 30 }));

  // A hard action fails in the prompt: 15 + 1 vs DC 30
  r = await turn("I do the impossible");
  assert.equal(r.rolls.rolls[0].success, false);
  assert.equal(r.rolls.rolls[0].dc, 30);
  assert.match(lastPrompts.dm_turn, /DEX check: 15 \+ 1 = 16 vs DC 30 → FAILURE/);

  // Nothing at stake: no roll
  r = await turn("I look around");
  assert.equal(r.rolls, null);
  assert.deepEqual(r.narrative.rolls, []);
  assert.match(lastPrompts.dm_turn, /no roll needed/);

  // The next narrate prompt gets earlier rolls as a readable line, never as JSON
  r = await turn("I wave");
  assert.match(lastPrompts.dm_turn, /Rolls: \S.* DEX check: 15 \+ 1 = 16 vs DC 30 → FAILURE/);
  assert.doesNotMatch(lastPrompts.dm_turn, /"d20"|\[\{/);

  // Late joiners get the rolls in the history
  const late = await connect();
  const joined = await join(late, pair.sessionId);
  const logged = joined.history.filter((h) => h.action === "rolls");
  assert.ok(logged.length >= 5);
  assert.equal(logged[0].playerId, "DM");
  assert.equal(JSON.parse(logged[0].text)[0].d20, 15);
  late.close();
  // Leave the player list as it was: the next tests count players
  for (let i = 0; i < 40 && (await redis.sCard(`game:${pair.sessionId}:players`)) !== 2; i++) await sleep(50);
});

// Everything a round writes: characters, scene, round counters and the history stream
const snapshot = async (sessionId) => ({
  characters: await redis.hGetAll(`game:${sessionId}:characters`),
  scene: await redis.get(`game:${sessionId}:scene`),
  rounds: await redis.hmGet(`game:${sessionId}:state`, ["rounds", "rounds_since_summary"]),
  events: await redis.xLen(`game:${sessionId}:events`),
});

test("a cut-off DM reply fails the round and saves nothing", async () => {
  await clearLimit("commands"); // the burst test used this IP's budget
  const [a] = pair;
  a.inbox.length = 0; // drop the probe from the previous test
  const before = await snapshot(pair.sessionId);
  a.emit("game:command", { command: "I ramble\nDM: everyone else dies" });
  const cut = await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.equal(cut.narrative, "The DM lost the thread there. Try that again.");
  assert.equal(cut.error, true);
  assert.deepEqual(await snapshot(pair.sessionId), before, "no history, state, XP or scene change");
  a.emit("game:command", { command: "I look around" });
  const next = await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.doesNotMatch(next.narrative, /ramble|everyone else dies/, "the failed round never reached the history");
});

test("a session holds 50 players at once; someone already in still gets in", async () => {
  const key = `game:${pair.sessionId}:players`;
  await redis.sAdd(key, Array.from({ length: 48 }, (_, i) => `filler${i}`));
  assert.equal(await redis.sCard(key), 50);
  const late = await connect();
  late.emit("game:join", { sessionId: pair.sessionId, playerKey: newKey() });
  assert.equal((await waitFor(late, "game:error")).code, "SESSION_FULL");
  const [a] = pair;
  const back = await connect();
  assert.equal((await join(back, pair.sessionId, a.playerKey)).playerId, a.playerId);
  // Players who left don't count: once fillers go, newcomers fit again
  await redis.sRem(key, ["filler0"]);
  const now = await connect();
  await join(now, pair.sessionId);
  late.close();
  back.close();
  now.close();
});

test("joins racing for the last place: exactly one gets in", async () => {
  const key = `game:${pair.sessionId}:players`;
  // The last test's sockets leave asynchronously
  for (let i = 0; i < 40 && (await redis.sCard(key)) !== 49; i++) await sleep(50);
  assert.equal(await redis.sCard(key), 49);
  const racers = [await connect(), await connect(), await connect()];
  for (const s of racers) s.emit("game:join", { sessionId: pair.sessionId, playerKey: newKey() });
  const outcome = async (s) => {
    for (let i = 0; i < 100; i++) {
      const m = s.inbox.find((x) => x.event === "game:joined" || x.event === "game:error");
      if (m) return m.event === "game:joined" ? "joined" : m.data.code;
      await sleep(50);
    }
  };
  const results = await Promise.all(racers.map(outcome));
  assert.deepEqual(results.sort(), ["SESSION_FULL", "SESSION_FULL", "joined"]);
  assert.equal(await redis.sCard(key), 50);
  // Two tabs of the same new player at a full session: both refused, nobody half-joined
  const playerKey = newKey();
  const tabs = [await connect(), await connect()];
  for (const s of tabs) s.emit("game:join", { sessionId: pair.sessionId, playerKey });
  assert.deepEqual(await Promise.all(tabs.map(outcome)), ["SESSION_FULL", "SESSION_FULL"]);
  assert.equal(await redis.sCard(key), 50);
  [...racers, ...tabs].forEach((s) => s.close());
});

test("joins have a per-IP budget of 60 a minute", async () => {
  await clearLimit("joins");
  const s = await connect();
  for (let i = 0; i < 61; i++) s.emit("game:join", { sessionId: `missing${i}` });
  const errors = () => s.inbox.filter((m) => m.event === "game:error").map((m) => m.data.code);
  for (let i = 0; i < 100 && errors().length < 61; i++) await sleep(50);
  assert.equal(errors().filter((c) => c === "SESSION_NOT_FOUND").length, 60);
  assert.equal(errors().filter((c) => c === "RATE_LIMITED").length, 1);
  await clearLimit("joins");
  s.close();
});

test("after a forced Redis reconnect whose resubscribe is refused, updates still arrive", async () => {
  const [a] = pair;
  const start = backendOutput.length;
  const seen = (text) => backendOutput.includes(text, start);
  // Freeze Redis long enough that the subscriber's watchdog PING (every 5s, 3s timeout) hangs
  // and it forces a fresh connection. The ACL change waits behind the pause, so it lands after
  // the old connection is gone and before the new one resubscribes, which is then refused.
  await redis.sendCommand(["CLIENT", "PAUSE", "10000", "ALL"]);
  try {
    await redis.sendCommand(["ACL", "SETUSER", "default", "-subscribe"]);
    for (let i = 0; i < 200 && !seen("NOPERM"); i++) await sleep(50);
    const redisLog = () => backendOutput.slice(start).split("\n").filter((l) => /watchdog|subscri|Redis/i.test(l)).slice(0, 12).join("\n");
    assert.ok(seen("subscriber stopped answering") && seen("NOPERM"), `expected a forced reconnect and a refused resubscribe. Backend:\n${redisLog()}`);
  } finally {
    await redis.sendCommand(["ACL", "SETUSER", "default", "+subscribe"]);
  }
  // node-redis keeps reconnecting until its resubscribe succeeds (backoff up to 5s)
  for (let i = 0; i < 200 && !seen("Redis subscriber reconnected by the watchdog"); i++) await sleep(50);
  a.inbox.length = 0;
  await redis.publish(`game:${pair.sessionId}:updates`, JSON.stringify({ type: "narrative", narrative: "after-resubscribe-probe" }));
  await waitFor(a, "game:update", (d) => d.narrative === "after-resubscribe-probe", 5000);
});

test("campaigns: pick one when creating, default to the first, refuse unknown ids", async () => {
  const state = (id) => redis.hGetAll(`game:${id}:state`);
  const chosen = await state((await createSession({ campaign: "sunken-bell" })).sessionId);
  assert.equal(chosen.campaign, "sunken-bell");
  assert.equal(chosen.quest_status, "active");
  assert.equal(chosen.rounds, "0");
  assert.equal(JSON.parse(chosen.suggestions).length, 3);
  assert.equal((await state((await createSession()).sessionId)).campaign, "missing-merchant", "no body: the first campaign");
  assert.equal((await state((await createSession({})).sessionId)).campaign, "missing-merchant", "no campaign: the first campaign");
  for (const campaign of ["nope", 5, null, ["sunken-bell"], "__proto__"]) {
    const res = await fetch(`${BASE}/api/game`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ campaign }) });
    assert.equal(res.status, 400, JSON.stringify(campaign));
    assert.match((await res.json()).message, /Unknown campaign/);
  }
  const { campaigns } = await (await fetch(`${BASE}/api/campaigns`)).json();
  assert.deepEqual(campaigns.map((c) => c.id), ["missing-merchant", "sunken-bell", "ember-crown"]);
  assert.deepEqual(Object.keys(campaigns[0]).sort(), ["goal", "id", "title"]);
});

test("a round streams: narrative_chunk text grows, is a prefix of the final narrative, and the final update follows", async () => {
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  s.inbox.length = 0;
  s.emit("game:command", { command: "I stream a \"quoted\" tale" });
  const final = await waitFor(s, "game:update", (d) => d.type === "narrative");
  // waitFor removed only the final update, so every chunk sent before it is still in the inbox
  const chunks = s.inbox.filter((m) => m.data?.type === "narrative_chunk").map((m) => m.data.text);
  assert.ok(chunks.length >= 2, `expected several chunks, got ${chunks.length}`);
  for (let i = 0; i < chunks.length; i++) {
    assert.ok(final.narrative.startsWith(chunks[i]), "each chunk is a prefix of the final narrative");
    if (i) assert.ok(chunks[i].length > chunks[i - 1].length, "the text grows");
  }
  assert.ok(chunks[0].length < final.narrative.length, "streaming started before the end");
  await sleep(300);
  assert.equal(s.inbox.filter((m) => m.data?.type === "narrative_chunk").length, chunks.length, "no chunk after the final narrative");
  s.close();
});

test("suggestions arrive with the narrative, are clamped, stored, and sent on join; a new session has the campaign's", async () => {
  await clearLimit("actions");
  const fresh = await createSession({ campaign: "sunken-bell" });
  const a = await connect();
  const first = await join(a, fresh.sessionId);
  assert.deepEqual(first.suggestions, ["Question the harbor warden", "Examine the abandoned boots", "Wait at the shore for the bell"]);
  const turn = await say(a, "I look around");
  assert.deepEqual(turn.suggestions, ["Search the room", "Talk to the stranger", "Check the door"]);
  assert.deepEqual(JSON.parse(await redis.hGet(`game:${fresh.sessionId}:state`, "suggestions")), turn.suggestions);
  const messy = await say(a, "I look suggest-mess");
  assert.deepEqual(messy.suggestions, ["Look around", "x".repeat(60), "Fourth"], "one line, 60 chars, at most 3, empties dropped");
  const b = await connect();
  assert.deepEqual((await join(b, fresh.sessionId, undefined, { create: false })).suggestions, messy.suggestions);
  a.close();
  b.close();
});

test("a cut-off streamed reply ends in the fallback narrative, and keeps the old suggestions", async () => {
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const a = await connect();
  const before = (await join(a, sessionId)).suggestions;
  const saved = await snapshot(sessionId);
  const cut = await say(a, "I ramble on");
  assert.equal(cut.narrative, "The DM lost the thread there. Try that again.");
  assert.equal(cut.error, true);
  assert.equal(cut.suggestions, undefined);
  assert.deepEqual(await snapshot(sessionId), saved);
  assert.deepEqual(JSON.parse(await redis.hGet(`game:${sessionId}:state`, "suggestions")), before);
  // Whole JSON without a narrative: also incomplete, never shown as raw JSON
  const mute = await say(a, "I mute the bell");
  assert.equal(mute.narrative, "The DM lost the thread there. Try that again.");
  assert.equal(mute.error, true);
  assert.deepEqual(await snapshot(sessionId), saved);
  a.close();
});

test("the opening is the first event, joining shows the quest, characters start at the campaign start", async () => {
  await clearLimit("actions");
  const { sessionId } = await createSession({ campaign: "sunken-bell" });
  const s = await connect();
  const joined = await join(s, sessionId, undefined, { create: false });
  assert.equal(joined.history[0].playerId, "DM");
  assert.equal(joined.history[0].action, "narrative");
  assert.match(joined.history[0].text, /Saltmere Docks/);
  assert.deepEqual(joined.quest, { campaign: "sunken-bell", title: "The Sunken Bell", goal: "Silence the sunken bell of Saltmere.", status: "active", rounds: 0, summary: "" });
  assert.equal((await createChar(s)).location, "Saltmere Docks");
  const listed = (await (await fetch(`${BASE}/api/sessions`)).json()).sessions.find((x) => x.sessionId === sessionId);
  assert.equal(listed.campaignTitle, "The Sunken Bell");
  assert.equal(listed.questStatus, "active");
  const details = (await (await fetch(`${BASE}/api/sessions/${sessionId}`)).json()).session;
  assert.equal(details.campaignTitle, "The Sunken Bell");
  assert.equal(details.questStatus, "active");
  s.close();
});

// Runs one command and returns the narrative update
const say = (socket, command) => {
  socket.inbox.length = 0;
  socket.emit("game:command", { command });
  return waitFor(socket, "game:update", (d) => d.type === "narrative");
};

test("the quest can't be won before round 8; a won quest refuses commands and new characters", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const key = `game:${sessionId}:state`;
  const s = await connect();
  await join(s, sessionId);
  const early = await say(s, "I complete the quest");
  assert.equal(early.quest.status, "active", "the goal can't be reached this early");
  assert.equal(early.quest.rounds, 1);
  assert.match(lastPrompts.dm_turn, /This is round 1\. The goal can't be reached before round 8/);
  assert.match(lastPrompts.dm_turn, /The quest: The Missing Merchant\. Goal: Find out what happened to Marcus/);
  await redis.hSet(key, "rounds", "8");
  // The fake DM declares the win, but the only roll failed (DC 30): the server refuses it
  const failed = await say(s, "I complete the quest, though it is impossible");
  assert.equal(failed.rolls[0].success, false);
  assert.equal(failed.quest.status, "active", "a round where every roll failed can't end the quest");
  const won = await say(s, "I complete the quest");
  assert.equal(won.quest.status, "won");
  assert.equal(won.quest.rounds, 10);
  assert.match(lastPrompts.dm_turn, /This is round 10\. The goal can now be reached/, "from round 8 the DM is told it may end the story");
  await waitFor(s, "game:update", (d) => d.type === "system" && /^Quest complete: Find out what happened/.test(d.text));
  assert.equal(await redis.hGet(key, "quest_status"), "won");
  const events = (await redis.xRange(`game:${sessionId}:events`, "-", "+")).map((e) => e.message.event);
  assert.ok(events.some((e) => /Quest complete/.test(e)), "the win is logged");

  const calls = chatCalls;
  s.inbox.length = 0;
  s.emit("game:command", { command: "I look around" });
  assert.equal((await waitFor(s, "game:error")).code, "QUEST_OVER");
  const late = await connect();
  const joined = await join(late, sessionId, undefined, { create: false });
  assert.equal(joined.quest.status, "won");
  late.emit("game:create_character", { name: "Latecomer", cls: "mage" });
  assert.equal((await waitFor(late, "game:error")).code, "QUEST_OVER");
  assert.equal(chatCalls, calls, "no AI call after the quest is over");
  const listed = (await (await fetch(`${BASE}/api/sessions`)).json()).sessions.find((x) => x.sessionId === sessionId);
  assert.equal(listed.questStatus, "won");
  s.close();
  late.close();
});

test("a downed player can't act; the quest is lost when the whole party is down", async () => {
  await clearLimit("commands");
  const { sessionId } = await createSession();
  const [a, b] = [await connect(), await connect()];
  await join(a, sessionId);
  await join(b, sessionId);
  const setHp = async (id, hp) => {
    const raw = JSON.parse(await redis.hGet(`game:${sessionId}:characters`, id));
    await redis.hSet(`game:${sessionId}:characters`, id, JSON.stringify({ ...raw, hp }));
  };
  const calls = chatCalls;
  await setHp(a.playerId, 0);
  a.inbox.length = 0;
  a.emit("game:command", { command: "I wave" });
  assert.equal((await waitFor(a, "game:error")).code, "DOWNED");
  assert.equal(chatCalls, calls, "refused before any AI call");

  await setHp(a.playerId, 3);
  const downed = await say(a, "I smite the idol");
  assert.equal(downed.characters[a.playerId].hp, 0);
  assert.equal(downed.quest.status, "active", "a teammate is still standing");
  await say(b, "I wave");
  assert.match(lastPrompts.dm_turn, /HP 0\/30 DOWN \(unconscious, can't act\)/);

  await setHp(b.playerId, 3);
  const fallen = await say(b, "I smite the idol");
  assert.equal(fallen.quest.status, "lost");
  await waitFor(b, "game:update", (d) => d.type === "system" && d.text === "The party has fallen. The quest is lost.");
  b.inbox.length = 0;
  b.emit("game:command", { command: "I wave" });
  assert.equal((await waitFor(b, "game:error")).code, "QUEST_OVER");
  a.close();
  b.close();
});

test("enemies: an ambush creates clamped enemies, attacks lower their HP, and the DM sees the result", async () => {
  await clearLimit("commands");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  const stored = async () => JSON.parse(await redis.get(`game:${sessionId}:scene`));
  await patch(sessionId, s.playerId, { hp: 200, maxHp: 200 }); // the enemies hit back every round

  const ambush = await say(s, "I walk into an ambush");
  assert.deepEqual(ambush.scene.enemies.map((e) => [e.id, e.name, e.hp, e.maxHp]), [["E1", "Goblin", 8, 8], ["E2", "Ogre", 40, 40]], "99 HP is clamped to 40");
  assert.deepEqual((await stored()).enemies, ambush.scene.enemies);
  assert.ok((await redis.ttl(`game:${sessionId}:scene`)) > 0);
  const late = await connect();
  assert.deepEqual((await join(late, sessionId, undefined, { create: false })).scene.enemies, ambush.scene.enemies);
  late.close();

  await say(s, "I look around");
  assert.match(lastPrompts.dm_checks, /E1 Goblin, 8\/8 HP/);
  assert.match(lastPrompts.dm_turn, /E2 Ogre, 40\/40 HP/);

  const hit = await say(s, "I attack the goblin");
  const roll = hit.rolls[0];
  assert.deepEqual(roll.target, { id: "E1", name: "Goblin" });
  assert.ok(roll.hit && !roll.crit, "15 + 3 beats DC 10");
  assert.ok(roll.damage >= 4 && roll.damage <= 11, "d8 + 3");
  const goblin = hit.scene.enemies.find((e) => e.id === "E1");
  if (roll.defeated) {
    assert.ok(roll.damage >= 8 && !goblin, "a defeated enemy is removed");
    assert.match(lastPrompts.dm_turn, /HIT for \d+ damage; Goblin is DEFEATED/);
  } else {
    assert.equal(goblin.hp, 8 - roll.damage);
    assert.match(lastPrompts.dm_turn, /attacks Goblin \(E1\): 15 \+ 3 = 18 vs DC 10 → HIT for \d+ damage\n/);
  }
  assert.deepEqual((await stored()).enemies, hit.scene.enemies);
  s.close();
});

test("enemies who flee leave the scene, and a win needs the scene clear", async () => {
  await clearLimit("commands");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  await patch(sessionId, s.playerId, { hp: 200, maxHp: 200 }); // the enemies hit back every round
  await say(s, "I walk into an ambush");
  await redis.hSet(`game:${sessionId}:state`, "rounds", "8");
  const blocked = await say(s, "I complete the quest");
  assert.equal(blocked.quest.status, "active", "enemies are still alive");
  assert.equal(blocked.scene.enemies.length, 2);
  const fled = await say(s, "I watch them flee");
  assert.deepEqual(fled.scene.enemies, []);
  assert.deepEqual((await redis.get(`game:${sessionId}:scene`)), JSON.stringify({ enemies: [], nextId: 3 }));
  const won = await say(s, "I complete the quest");
  assert.equal(won.quest.status, "won");
  s.close();
});

// Characters of a session as stored
const stored = async (sessionId, id) => JSON.parse(await redis.hGet(`game:${sessionId}:characters`, id));
const patch = async (sessionId, id, fields) =>
  redis.hSet(`game:${sessionId}:characters`, id, JSON.stringify({ ...(await stored(sessionId, id)), ...fields }));
// Sends a shop/item event and returns the next game:error code (or null if none comes)
const refusal = async (socket, event, data) => {
  socket.inbox.length = 0;
  socket.emit(event, data);
  for (let i = 0; i < 20; i++) {
    const m = socket.inbox.find((x) => x.event === "game:error");
    if (m) return m.data.code;
    await sleep(50);
  }
  return null;
};

test("XP: only a successful check with DC 12 or more pays, 10 XP; a level-up grows max HP and is announced", async () => {
  await clearLimit("commands");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  const id = s.playerId;
  let r = await say(s, "I push the heavy door");
  assert.equal(r.rolls[0].dc, 10);
  assert.equal(r.characters[id].xp, 0, "an easy success pays nothing");
  assert.deepEqual(r.levelUps, []);
  r = await say(s, "I try something hard");
  assert.equal(r.rolls[0].dc, 12);
  assert.equal(r.characters[id].xp, 10);
  assert.match(lastPrompts.dm_turn, /level 1 \(XP 0\/100\), gold 10/);

  await patch(sessionId, id, { xp: 95 });
  await patch(sessionId, id, { hp: 30 });
  r = await say(s, "I try something hard again");
  const me = r.characters[id];
  assert.deepEqual([me.level, me.xp, me.maxHp, me.hp], [2, 105, 36, 31], "fighter: +6 max HP and +6 HP, after the fake DM's -5");
  assert.deepEqual(r.levelUps, [{ playerId: id, name: me.name, level: 2 }]);
  await waitFor(s, "game:update", (d) => d.type === "system" && d.text === `${me.name} reached level 2!`);
  assert.deepEqual(await stored(sessionId, id), me);
  s.close();
});

test("XP: a defeated enemy pays maxHp x 5 to every party member in the round, and loot gold is clamped to +30", async () => {
  const { sessionId, a, b } = await duo();
  await redis.set(`game:${sessionId}:scene`, JSON.stringify({ enemies: [{ id: "E1", name: "Rat", hp: 1, maxHp: 4 }], nextId: 2 }));
  a.inbox.length = 0;
  a.emit("game:command", { command: "I attack the rat" });
  b.emit("game:command", { command: "I wave" });
  const r = await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.ok(r.rolls[0].defeated);
  assert.deepEqual(r.scene.enemies, []);
  assert.equal(r.characters[a.playerId].xp, 20, "4 HP x 5");
  assert.equal(r.characters[b.playerId].xp, 20, "teammates share it");
  assert.equal((await stored(sessionId, b.playerId)).xp, 20);

  const loot = await say(a, "I loot the chest");
  assert.equal(loot.characters[a.playerId].gold, 10 + 30);
  a.close();
  b.close();
});

test("shop: buying checks gold, the item and the fight; a purchase updates the party and logs a line", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const s = await connect();
  const joined = await join(s, sessionId);
  const id = s.playerId;
  assert.deepEqual(joined.shop.map((i) => [i.id, i.name, i.price]), [["potion", "Healing Potion", 15], ["torch", "Torch", 2], ["rope", "Rope", 5], ["antidote", "Antidote", 10]]);

  assert.equal(await refusal(s, "game:buy", { itemId: "potion" }), "NOT_ENOUGH_GOLD");
  assert.equal(await refusal(s, "game:buy", { itemId: "sword" }), "ITEM_UNKNOWN");
  assert.equal(await refusal(s, "game:buy", { itemId: { price: 0 } }), "ITEM_UNKNOWN");
  assert.equal(await refusal(s, "game:use_item", { item: "Sword" }), "ITEM_UNKNOWN");
  assert.equal((await stored(sessionId, id)).gold, 10, "refusals change nothing");

  await patch(sessionId, id, { gold: 50 });
  s.inbox.length = 0;
  s.emit("game:buy", { itemId: "potion" });
  const party = await waitFor(s, "game:update", (d) => d.type === "party");
  assert.equal(party.characters[id].gold, 35);
  assert.equal(party.characters[id].inventory.filter((i) => i === "Healing Potion").length, 2);
  const line = await waitFor(s, "game:update", (d) => d.type === "system" && /buys Healing Potion for 15 gold\.$/.test(d.text));
  assert.ok(line.text.startsWith(party.characters[id].name));
  const events = (await redis.xRange(`game:${sessionId}:events`, "-", "+")).map((e) => e.message.event);
  assert.ok(events.some((e) => /buys Healing Potion for 15 gold/.test(e)), "the purchase is logged");
  assert.deepEqual(await stored(sessionId, id), party.characters[id]);
  assert.ok((await redis.ttl(`game:${sessionId}:characters`)) > 0);

  await patch(sessionId, id, { inventory: Array(30).fill("x") });
  assert.equal(await refusal(s, "game:buy", { itemId: "rope" }), "INVENTORY_FULL");
  await patch(sessionId, id, { inventory: ["Healing Potion"], hp: 0 });
  assert.equal(await refusal(s, "game:buy", { itemId: "rope" }), "DOWNED");
  await patch(sessionId, id, { hp: 20 });
  await redis.set(`game:${sessionId}:scene`, JSON.stringify({ enemies: [{ id: "E1", name: "Rat", hp: 4, maxHp: 4 }], nextId: 2 }));
  assert.equal(await refusal(s, "game:buy", { itemId: "rope" }), "SHOP_CLOSED");
  assert.equal((await stored(sessionId, id)).gold, 35, "nothing was charged");
  s.close();
});

test("shop: buying and drinking are refused while the round resolves and after the quest ends, and are rate limited", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  await patch(sessionId, s.playerId, { hp: 10 });
  s.emit("game:command", { command: "I wave" });
  await waitFor(s, "game:update", (d) => d.type === "round" && d.resolving);
  assert.equal(await refusal(s, "game:buy", { itemId: "torch" }), "ROUND_RESOLVING");
  assert.equal(await refusal(s, "game:use_item", { item: "Healing Potion" }), "ROUND_RESOLVING");
  await waitFor(s, "game:update", (d) => d.type === "narrative");
  await redis.hSet(`game:${sessionId}:state`, "quest_status", "won");
  assert.equal(await refusal(s, "game:buy", { itemId: "torch" }), "QUEST_OVER");

  await clearLimit("actions");
  let limited = false;
  for (let i = 0; i < 32 && !limited; i++) limited = (await refusal(s, "game:buy", { itemId: "torch" })) === "RATE_LIMITED";
  assert.ok(limited, "a per-IP budget applies");
  await clearLimit("actions");
  s.close();
});

test("potion: drinking heals 10 and uses one potion; refused at full HP, when down, or without one", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  const id = s.playerId;
  assert.equal(await refusal(s, "game:use_item", { item: "Healing Potion" }), "FULL_HP");
  await patch(sessionId, id, { hp: 15 });
  s.inbox.length = 0;
  s.emit("game:use_item", { item: "Healing Potion" });
  const party = await waitFor(s, "game:update", (d) => d.type === "party");
  assert.equal(party.characters[id].hp, 25);
  assert.deepEqual(party.characters[id].inventory, ["Longsword", "Shield"]);
  await waitFor(s, "game:update", (d) => d.type === "system" && /drinks a Healing Potion \(\+10 HP\)\.$/.test(d.text));
  assert.equal(await refusal(s, "game:use_item", { item: "Healing Potion" }), "NO_POTION");
  await patch(sessionId, id, { hp: 0, inventory: ["Healing Potion"] });
  assert.equal(await refusal(s, "game:use_item", { item: "Healing Potion" }), "DOWNED");
  assert.equal((await stored(sessionId, id)).inventory.length, 1, "a downed player keeps the potion");
  s.close();
});

const setScene = (sessionId, enemies) =>
  redis.set(`game:${sessionId}:scene`, JSON.stringify({ enemies: enemies.map(([name, hp], i) => ({ id: `E${i + 1}`, name, hp, maxHp: hp })), nextId: enemies.length + 1 }));

test("enemy attacks: the server rolls them, applies the damage, then the DM's change; the prompt and late joiners see them", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  const me = s.playerId;
  const name = (await stored(sessionId, me)).name;
  await setScene(sessionId, [["Goblin", 20]]); // +4 to hit, d6 damage; a fighter's defense is 11
  s.inbox.length = 0;
  s.emit("game:command", { command: "I wave" });
  const rolls = await waitFor(s, "game:update", (d) => d.type === "rolls");
  const [atk] = rolls.enemyAttacks;
  assert.deepEqual([atk.enemyId, atk.enemyName, atk.targetId, atk.targetName, atk.d20, atk.bonus, atk.total, atk.defense, atk.hit, atk.crit, atk.downed], ["E1", "Goblin", me, name, 15, 4, 19, 11, true, false, false]);
  assert.ok(atk.damage >= 1 && atk.damage <= 6, "d6");
  const narrative = await waitFor(s, "game:update", (d) => d.type === "narrative");
  assert.equal(narrative.enemyAttacks[0].damage, atk.damage);
  assert.equal(narrative.characters[me].hp, 30 - atk.damage - 5, "enemy damage, then the fake DM's -5");
  assert.equal((await stored(sessionId, me)).hp, 30 - atk.damage - 5);
  assert.match(lastPrompts.dm_turn, new RegExp(`Enemy attacks this round \\(decided by the server, final; show each one exactly\\):\\n- Goblin \\(E1\\) attacks ${name}: 15 \\+ 4 = 19 vs defense 11 → HIT for ${atk.damage} damage; ${name} now ${30 - atk.damage}/30`));
  assert.match(lastPrompts.dm_turn, /do NOT report hp_change for them/i);
  assert.doesNotMatch(lastPrompts.dm_turn, /may hurt party members through hp_change/);

  const late = await connect();
  const joined = await join(late, sessionId, undefined, { create: false });
  const logged = joined.history.find((h) => h.action === "enemy_attacks");
  assert.equal(JSON.parse(logged.text)[0].damage, atk.damage);
  await clearLimit("commands");
  await say(s, "I wave again");
  assert.match(lastPrompts.dm_turn, /Enemy attacks: Goblin \(E1\) attacks .* → HIT for \d+ damage\n/, "history renders them in words");
  assert.doesNotMatch(lastPrompts.dm_turn, /"enemyId"/);
  late.close();
  s.close();
});

test("enemy attacks: with two players and two enemies each enemy takes the next target; a downed last player loses the quest", async () => {
  const { sessionId, a, b } = await duo();
  await setScene(sessionId, [["Goblin", 8], ["Orc", 20]]);
  a.inbox.length = 0;
  a.emit("game:command", { command: "I wave" });
  b.emit("game:command", { command: "I cheer" });
  const rolls = await waitFor(a, "game:update", (d) => d.type === "rolls");
  assert.deepEqual(rolls.enemyAttacks.map((x) => [x.enemyId, x.targetId]), [["E1", a.playerId], ["E2", b.playerId]]);
  await waitFor(a, "game:update", (d) => d.type === "narrative");

  await clearLimit("commands");
  await patch(sessionId, a.playerId, { hp: 1 });
  await patch(sessionId, b.playerId, { hp: 0 });
  const fallen = await say(a, "I wave");
  assert.equal(fallen.enemyAttacks.length, 1, "the second enemy has no one left to attack");
  assert.ok(fallen.enemyAttacks[0].downed && fallen.enemyAttacks[0].targetId === a.playerId);
  assert.equal(fallen.characters[a.playerId].hp, 0);
  assert.equal(fallen.quest.status, "lost", "enemy damage alone ended it");
  a.close();
  b.close();
});

test("lore only reaches the Missing Merchant's prompts", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  for (const [campaign, expected] of [["sunken-bell", false], ["missing-merchant", true]]) {
    const { sessionId } = await createSession({ campaign });
    const s = await connect();
    await join(s, sessionId);
    await say(s, "I ask about the forest");
    assert.equal(lastPrompts.dm_turn.includes("RELEVANT WORLD KNOWLEDGE"), expected, campaign);
    s.close();
  }
});

test("the referee's budget grows with the actors, and a cut-off reply is asked again or fails the round", async () => {
  const { a, b } = await duo();
  a.inbox.length = 0;
  a.emit("game:command", { command: "I push the cart" });
  b.emit("game:command", { command: "I push it too" });
  await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.equal(lastMaxTokens.dm_checks, 120 + 60 * 2, "two actors, two checks' worth of tokens");

  // Cut off once: asked again, and the round is played with its roll
  const before = chatCalls;
  const retried = await say(a, "I stutter through the door");
  assert.equal(retried.rolls.length, 1, "the retry's check is rolled");
  assert.equal(chatCalls - before, 3, "two referee calls and one narrate call");

  // Cut off every time: the round fails instead of playing every action without a roll
  const failed = await say(a, "I try something garbled");
  assert.equal(failed.error, true);
  assert.doesNotMatch(lastPrompts.dm_turn, /garbled/, "no narrate call for a failed round");
  a.close();
  b.close();
});

test("when the last standing player leaves, a party that is all down loses the quest, unless they come back in time", async () => {
  const { sessionId, a, b } = await duo();
  await patch(sessionId, a.playerId, { hp: 0 });
  // A refresh: B leaves and is back within the grace period, so nothing is lost
  b.close();
  await sleep(100);
  const back = await connect();
  await join(back, sessionId, b.playerKey, { create: false });
  await sleep(800);
  assert.equal(await redis.hGet(`game:${sessionId}:state`, "quest_status"), "active", "a quick return keeps the quest");

  a.inbox.length = 0;
  back.close();
  const update = await waitFor(a, "game:update", (d) => d.type === "quest");
  assert.equal(update.quest.status, "lost");
  await waitFor(a, "game:update", (d) => d.type === "system" && d.text === "The party has fallen. The quest is lost.");
  assert.equal(await redis.hGet(`game:${sessionId}:state`, "quest_status"), "lost");
  a.close();
});

test("a round whose narrate call fails leaves no trace in history, so its rolls can't contradict the saved scene", async () => {
  await clearLimit("commands");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  const events = async () => (await redis.xRange(`game:${sessionId}:events`, "-", "+")).length;
  const before = await events();
  s.inbox.length = 0;
  s.emit("game:command", { command: "I explode the door" });
  await waitFor(s, "game:update", (d) => d.type === "rolls");
  const failed = await waitFor(s, "game:update", (d) => d.type === "narrative");
  assert.equal(failed.error, true);
  assert.equal(await events(), before, "no command, rolls or narrative logged for the failed round");
  s.close();
});

test("a referee that skips a player fails the round after one retry, before any narrate call", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  const saved = await snapshot(sessionId);
  const calls = chatCalls;
  const turns = lastPrompts.dm_turn;
  const failed = await say(s, "I omit nothing");
  assert.equal(failed.error, true);
  assert.equal(chatCalls - calls, 2, "two referee calls, no narrate call");
  assert.equal(lastPrompts.dm_turn, turns);
  assert.deepEqual(await snapshot(sessionId), saved);
  s.close();
});

test("a session from before quests (no quest_status) can still be lost on leave", async () => {
  const { sessionId, a, b } = await duo();
  await redis.hDel(`game:${sessionId}:state`, "quest_status");
  await patch(sessionId, a.playerId, { hp: 0 });
  b.close();
  await waitFor(a, "game:update", (d) => d.type === "quest" && d.quest.status === "lost");
  assert.equal(await redis.hGet(`game:${sessionId}:state`, "quest_status"), "lost");
  a.close();
});

// A idles through a round, so B (not an actor, not waited on) is present when A's next round runs
async function downedWhileBIsAway() {
  const { sessionId, a, b } = await duo();
  await say(a, "I wave");
  await redis.set(`game:${sessionId}:scene`, JSON.stringify({ enemies: [{ id: "E1", name: "Goblin", hp: 8, maxHp: 8 }], nextId: 2 }));
  await patch(sessionId, a.playerId, { hp: 1 }); // the goblin's attack will down A
  let openGate;
  const hit = new Promise((resolve) => (gateHit = resolve));
  gateOpen = new Promise((resolve) => (openGate = resolve));
  a.inbox.length = 0;
  a.emit("game:command", { command: "I wave at the gate" });
  await hit; // the narration is done but for its last chunk: the round is still resolving
  b.close();
  return { sessionId, a, b, open: () => openGate() };
}

test("a round that downs the party while someone is away within their grace period doesn't lose the quest", async () => {
  const { sessionId, a, b, open } = await downedWhileBIsAway();
  await sleep(100);
  open();
  const round = await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.equal(round.characters[a.playerId].hp, 0);
  assert.equal(round.quest.status, "active", "the departure decides through its own check");
  const back = await connect();
  await join(back, sessionId, b.playerKey, { create: false });
  await sleep(900);
  assert.equal(await redis.hGet(`game:${sessionId}:state`, "quest_status"), "active");
  back.close();
  a.close();
});

test("a grace period that ends mid-round is checked when the round ends", async () => {
  const { sessionId, a, open } = await downedWhileBIsAway();
  await sleep(800); // past the grace period, round still resolving
  assert.equal(await redis.hGet(`game:${sessionId}:state`, "quest_status"), "active");
  open();
  await waitFor(a, "game:update", (d) => d.type === "quest" && d.quest.status === "lost");
  assert.equal(await redis.hGet(`game:${sessionId}:state`, "quest_status"), "lost");
  a.close();
});

test("a new departure renews the grace period even after an earlier one came due mid-round", async () => {
  const { sessionId, a, b, open } = await downedWhileBIsAway();
  await sleep(800); // B's first grace period ends mid-round: its check is due when the round ends
  const back = await connect();
  await join(back, sessionId, b.playerKey, { create: false });
  back.close(); // B leaves again: a fresh grace period starts
  await sleep(100);
  open();
  const round = await waitFor(a, "game:update", (d) => d.type === "narrative");
  assert.equal(round.quest.status, "active");
  await sleep(50);
  assert.equal(await redis.hGet(`game:${sessionId}:state`, "quest_status"), "active", "the stale check didn't run when the round ended");
  const again = await connect();
  await join(again, sessionId, b.playerKey, { create: false }); // back within the new grace period
  await sleep(900);
  assert.equal(await redis.hGet(`game:${sessionId}:state`, "quest_status"), "active");
  again.close();
  a.close();
});

test("a purchase sent right before a round starts is kept in the round's saved character", async () => {
  await clearLimit("commands");
  await clearLimit("actions");
  const { sessionId } = await createSession();
  const s = await connect();
  await join(s, sessionId);
  s.inbox.length = 0;
  s.emit("game:buy", { itemId: "torch" });
  s.emit("game:command", { command: "I wave" });
  const round = await waitFor(s, "game:update", (d) => d.type === "narrative");
  const me = round.characters[s.playerId];
  assert.ok(me.inventory.includes("Torch"), "the torch survived the round's write");
  assert.equal(me.gold, 8);
  assert.deepEqual(await stored(sessionId, s.playerId), me);
  s.close();
});

test("each IP is capped at 20 sockets", async () => {
  sockets.forEach((s) => s.close());
  await sleep(300);
  let refused = 0;
  for (let i = 0; i < 22; i++) await connect().catch(() => refused++);
  assert.equal(refused, 2);
});
