export type Stat = "str" | "dex" | "int" | "cha";
export const STATS: Stat[] = ["str", "dex", "int", "cha"];

// Mirrors backend/src/rules.ts; the class list itself comes from the server in game:joined
export interface ClassDef {
  label: string;
  stats: Record<Stat, number>;
  maxHp: number;
  damageDie: number;
  attackStat: Stat;
  hpPerLevel: number;
  kit: string[];
}

export interface Character {
  name: string;
  cls: string;
  stats: Record<Stat, number>;
  level: number;
  xp: number;
  gold: number;
  hp: number;
  maxHp: number;
  location: string;
  inventory: string[];
}

// One server-rolled d20 check, as sent in `rolls` updates and logged in history
export interface Roll {
  playerId: string;
  name: string;
  stat: Stat;
  dc: number;
  d20: number;
  bonus: number;
  total: number;
  success: boolean;
  reason: string;
  // Set for attacks; null for a plain check
  target: { id: string; name: string } | null;
  hit: boolean;
  crit: boolean;
  damage: number;
  defeated: boolean;
}

// One server-rolled enemy attack on a party member
export interface EnemyAttack {
  enemyId: string;
  enemyName: string;
  targetId: string;
  targetName: string;
  d20: number;
  bonus: number;
  total: number;
  defense: number;
  hit: boolean;
  crit: boolean;
  damage: number;
  downed: boolean;
}

export interface Enemy {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
}

export interface Scene {
  enemies: Enemy[];
}

export type QuestStatus = "active" | "won" | "lost";

// The shared goal of a session; the server owns the status
export interface Quest {
  campaign: string;
  title: string;
  goal: string;
  status: QuestStatus;
  rounds: number;
  summary: string;
}

export interface CampaignInfo {
  id: string;
  title: string;
  goal: string;
}

// Mirrors backend/src/rules.ts: total XP needed to reach level n
export const xpForLevel = (n: number) => 50 * n * (n - 1);

export const POTION = "Healing Potion";

// The fixed catalogue, sent by the server in game:joined
export interface ShopItem {
  id: string;
  name: string;
  price: number;
}

export interface LevelUp {
  playerId: string;
  name: string;
  level: number;
}

export const formatStat = (stat: Stat, value: number) =>
  `${stat.toUpperCase()} ${value >= 0 ? "+" : ""}${value}`;

// Who has declared an action this round, who is still awaited, and when the round closes
export interface RoundInfo {
  actions: { playerId: string; name: string; text: string }[];
  waitingOn: { playerId: string; name: string }[];
  deadline: number | null;
  resolving: boolean;
}

// One entry of the adventure log. playerId is a display label: a name, "You", "DM", "System" or "Dice"
export interface LogEntry {
  id: number;
  playerId: string;
  command: string;
  narrative: string;
  timestamp?: number;
  rolls?: Roll[];
  enemyAttacks?: EnemyAttack[];
  live?: boolean; // a roll that just happened (not history): its chip animates
}

// Number of copies of each item in `after` beyond what `before` had
export const gainedItems = (before: string[], after: string[]): string[] => {
  const left = [...before];
  return after.filter((item) => {
    const i = left.indexOf(item);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
};
