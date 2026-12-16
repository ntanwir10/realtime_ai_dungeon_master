import { getCharacters, loseIfPartyFallen, publishUpdate, resolveRound } from "./gameService.js";
import { isDown } from "./rules.js";

// How long a round waits for players who haven't acted yet (operator config)
const ROUND_WINDOW_MS = Number(process.env.ROUND_WINDOW_MS) || 20000;

// shortcut: in-memory and per instance (assumes one backend, like the rest of the live state);
// a restart drops open rounds, so use Redis if several instances ever run
const pending = new Map<string, { actions: Map<string, string>; deadline: number | null; timer?: NodeJS.Timeout }>();
const resolving = new Set<string>();
// Players who acted in the session's previous round; no entry means everyone counts as active
const active = new Map<string, Set<string>>();

// Item purchases and potions in flight: a round waits for them, so it never snapshots a character they are about to write
const itemOps = new Map<string, Promise<unknown>>();

// Runs an item operation one at a time per session; null while a round is resolving
export function withItemLock<T>(sessionId: string, op: () => Promise<T>): Promise<T> | null {
  if (resolving.has(sessionId)) return null;
  const run = (itemOps.get(sessionId) ?? Promise.resolve()).catch(() => {}).then(op);
  itemOps.set(sessionId, run);
  const done = () => itemOps.get(sessionId) === run && itemOps.delete(sessionId);
  run.then(done, done);
  return run;
}

// Background work must never reject: server.ts exits on unhandled rejections
const logged = (what: string) => (error: unknown) => console.error(`❌ Round ${what} failed:`, error);

// Players a round waits on: present, with a character, standing, and active
function waitingIds(sessionId: string, characters: Awaited<ReturnType<typeof getCharacters>>, acted: Map<string, string>) {
  const here = active.get(sessionId);
  return Object.entries(characters)
    .filter(([id, c]) => !acted.has(id) && !isDown(c) && (!here || here.has(id)))
    .map(([id]) => id);
}

export async function getRoundStatus(sessionId: string) {
  const round = pending.get(sessionId);
  const acted = round?.actions ?? new Map<string, string>();
  const characters = await getCharacters(sessionId, [...acted.keys()]);
  const named = (playerId: string) => ({ playerId, name: characters[playerId]?.name ?? "Someone" });
  return {
    actions: [...acted].map(([playerId, text]) => ({ ...named(playerId), text })),
    waitingOn: round ? waitingIds(sessionId, characters, acted).map(named) : [],
    deadline: round?.deadline ?? null,
    resolving: resolving.has(sessionId),
  };
}

const publishStatus = async (sessionId: string) =>
  publishUpdate(sessionId, { type: "round", ...(await getRoundStatus(sessionId)) });

async function resolve(sessionId: string) {
  const round = pending.get(sessionId);
  if (!round || resolving.has(sessionId)) return; // finishing a round runs maybeResolve again
  pending.delete(sessionId);
  clearTimeout(round.timer);
  resolving.add(sessionId);
  await itemOps.get(sessionId)?.catch(() => {});
  const actions = [...round.actions].map(([playerId, text]) => ({ playerId, text }));
  try {
    // Best effort: a failed status publish must not skip the round
    await publishStatus(sessionId).catch(logged("status"));
    await resolveRound(sessionId, actions, { deferLoss: () => defeatChecks.has(sessionId) || defeatDue.has(sessionId) });
  } catch (error) {
    logged("resolution")(error);
  } finally {
    resolving.delete(sessionId);
    if (defeatDue.delete(sessionId)) loseIfPartyFallen(sessionId).catch(logged("defeat check"));
    active.set(sessionId, new Set(actions.map((a) => a.playerId)));
    // Actions sent while resolving form the next round; if none, tell clients this one is over
    (pending.has(sessionId) ? maybeResolve(sessionId) : publishStatus(sessionId)).catch(logged("follow-up"));
  }
}

async function maybeResolve(sessionId: string) {
  const round = pending.get(sessionId);
  if (!round || resolving.has(sessionId)) return;
  const characters = await getCharacters(sessionId, [...round.actions.keys()]);
  // The round may have been resolved while we read: don't put a timer on a stale one
  if (pending.get(sessionId) !== round || resolving.has(sessionId)) return;
  if (!waitingIds(sessionId, characters, round.actions).length) return resolve(sessionId);
  if (!round.timer) {
    round.deadline = Date.now() + ROUND_WINDOW_MS;
    round.timer = setTimeout(() => resolve(sessionId).catch(logged("timer")), ROUND_WINDOW_MS);
  }
  await publishStatus(sessionId);
}

// Latest text wins; the caller has validated the player, the text and the session
export async function submitAction(sessionId: string, playerId: string, text: string) {
  const round = pending.get(sessionId) ?? { actions: new Map<string, string>(), deadline: null };
  round.actions.set(playerId, text);
  pending.set(sessionId, round);
  await maybeResolve(sessionId);
}

// New characters are waited on from their first round
export async function markActive(sessionId: string, playerId: string) {
  active.get(sessionId)?.add(playerId);
  if (pending.has(sessionId)) await publishStatus(sessionId);
}

// A refresh or a dropped connection isn't a retreat: defeat on leave waits this long after the
// last departure, and a player back by then (present again) keeps the quest alive (operator config)
const DEFEAT_GRACE_MS = Number(process.env.DEFEAT_GRACE_MS) || 30000;
const defeatChecks = new Map<string, NodeJS.Timeout>();
// Grace periods that ended mid-round: checked when the round does
const defeatDue = new Set<string>();

// Someone leaving may have been the last player a round waited on, or the last one standing
export async function onPresenceChange(sessionId: string) {
  clearTimeout(defeatChecks.get(sessionId));
  defeatDue.delete(sessionId); // a newer departure gets its own grace period: drop a check left due mid-round
  defeatChecks.set(
    sessionId,
    setTimeout(() => {
      defeatChecks.delete(sessionId);
      if (resolving.has(sessionId)) defeatDue.add(sessionId);
      else loseIfPartyFallen(sessionId).catch(logged("defeat check"));
    }, DEFEAT_GRACE_MS)
  );
  await maybeResolve(sessionId);
}

export function clearRound(sessionId: string) {
  clearTimeout(pending.get(sessionId)?.timer);
  pending.delete(sessionId);
  active.delete(sessionId);
  clearTimeout(defeatChecks.get(sessionId));
  defeatChecks.delete(sessionId);
  defeatDue.delete(sessionId);
}
