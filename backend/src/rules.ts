// Pure game rules: no Redis, OpenAI or Node imports, so tests can load this file directly.

export type ClassId = "fighter" | "rogue" | "mage";
export type Stat = "str" | "dex" | "int" | "cha";
export const STATS: Stat[] = ["str", "dex", "int", "cha"];

export interface ClassDef {
  label: string;
  stats: Record<Stat, number>;
  maxHp: number;
  damageDie: number;
  attackStat: Stat;
  hpPerLevel: number;
  kit: string[];
}

export const CLASSES: Record<ClassId, ClassDef> = {
  fighter: {
    label: "Fighter",
    stats: { str: 3, dex: 1, int: -1, cha: 0 },
    maxHp: 30,
    damageDie: 8,
    attackStat: "str",
    hpPerLevel: 6,
    kit: ["Longsword", "Shield", "Healing Potion"],
  },
  rogue: {
    label: "Rogue",
    stats: { str: 0, dex: 3, int: 1, cha: 1 },
    maxHp: 24,
    damageDie: 6,
    attackStat: "dex",
    hpPerLevel: 5,
    kit: ["Dagger", "Lockpicks", "Healing Potion"],
  },
  mage: {
    label: "Mage",
    stats: { str: -1, dex: 1, int: 3, cha: 1 },
    maxHp: 20,
    damageDie: 10,
    attackStat: "int",
    hpPerLevel: 4,
    kit: ["Staff", "Spellbook", "Healing Potion"],
  },
};

export interface Character {
  name: string;
  cls: ClassId;
  stats: Record<Stat, number>;
  level: number;
  xp: number;
  gold: number;
  hp: number;
  maxHp: number;
  location: string;
  inventory: string[];
}

export const MAX_ITEMS = 30;

export function newCharacter(name: string, cls: ClassId, location: string): Character {
  const def = CLASSES[cls];
  return {
    name,
    cls,
    stats: { ...def.stats },
    level: 1,
    xp: 0,
    gold: 10,
    hp: def.maxHp,
    maxHp: def.maxHp,
    location,
    inventory: [...def.kit],
  };
}

// Old-format characters (no name or class) count as "no character"
export function isCharacter(x: unknown): x is Character {
  const c = x as Character | null;
  return (
    !!c &&
    typeof c === "object" &&
    typeof c.name === "string" &&
    typeof c.cls === "string" &&
    Object.hasOwn(CLASSES, c.cls)
  );
}

// Reserved names would let a player pass as the DM in the prompt's history lines
const RESERVED_NAMES = ["dm", "system", "you"];
const NAME_PATTERN = /^[\p{L}\p{N} '\-]{1,24}$/u;

export function validateName(
  raw: unknown,
  taken: string[]
): { ok: true; name: string } | { ok: false; error: string; code: "NAME_INVALID" | "NAME_TAKEN" } {
  const invalid = (error: string) => ({ ok: false as const, error, code: "NAME_INVALID" as const });
  if (typeof raw !== "string") return invalid("Pick a name for your character.");
  const name = raw.trim().replace(/\s+/g, " ");
  if (!name) return invalid("Pick a name for your character.");
  if (!NAME_PATTERN.test(name)) {
    return invalid("Names use letters, numbers, spaces, apostrophes and hyphens, up to 24 characters.");
  }
  const lower = name.toLowerCase();
  if (RESERVED_NAMES.includes(lower)) return invalid("That name is reserved. Pick another.");
  if (taken.some((t) => t.toLowerCase() === lower)) {
    return { ok: false, error: "That name is already taken in this session.", code: "NAME_TAKEN" };
  }
  return { ok: true, name };
}

export const DC_MIN = 5;
export const DC_MAX = 30;
export const MAX_DAMAGE = 10;
export const MAX_HEAL = 10;
export const MAX_ITEMS_GAINED = 2;
export const MAX_GOLD_LOSS = 20;
export const MAX_GOLD_GAIN = 30;

export const rollDie = (sides: number, rng: () => number = Math.random): number =>
  Math.floor(rng() * sides) + 1;

export const checkBonus = (character: Character, stat: Stat): number =>
  character.stats[stat] + Math.floor(character.level / 3);

export interface CheckResult {
  stat: Stat;
  dc: number;
  d20: number;
  bonus: number;
  total: number;
  success: boolean;
}

export function resolveCheck(character: Character, stat: Stat, rawDc: number, d20: number): CheckResult {
  const dc = Number.isFinite(rawDc) ? Math.min(DC_MAX, Math.max(DC_MIN, Math.round(rawDc))) : 10;
  const bonus = checkBonus(character, stat);
  const total = d20 + bonus;
  return { stat, dc, d20, bonus, total, success: total >= dc };
}

// What the DM reports for one player in a round (OpenAI structured output)
export interface Change {
  location: string | null;
  hp_change: number;
  items_gained: string[];
  items_lost: string[];
  gold_change: number;
}

export function applyChange(character: Character, change: Change): Character {
  const inventory = [...character.inventory];
  for (const item of change.items_lost) {
    // One copy per reported loss: drinking one of two potions leaves the other
    const lost = item.trim().toLowerCase();
    const i = inventory.findIndex((own) => own.toLowerCase() === lost);
    if (i >= 0) inventory.splice(i, 1);
  }
  const gained = change.items_gained
    .map((i) => i.trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, MAX_ITEMS_GAINED);
  const hp = Math.max(-MAX_DAMAGE, Math.min(MAX_HEAL, Math.round(change.hp_change)));
  const gold = Math.max(-MAX_GOLD_LOSS, Math.min(MAX_GOLD_GAIN, Math.round(change.gold_change)));
  return {
    ...character,
    gold: Math.max(0, character.gold + gold),
    location: change.location?.trim().slice(0, 80) || character.location,
    hp: Math.max(0, Math.min(character.maxHp, character.hp + hp)),
    inventory: [...inventory, ...gained].slice(-MAX_ITEMS),
  };
}

// --- Campaigns and the quest arc ---
export interface Campaign {
  id: string;
  title: string;
  goal: string;
  start: string;
  opening: string;
  suggestions: [string, string, string];
}

export const CAMPAIGNS: Campaign[] = [
  {
    id: "missing-merchant",
    title: "The Missing Merchant",
    goal: "Find out what happened to Marcus the merchant in the Dark Forest and bring him, or the truth, home.",
    start: "The Rusty Anchor Tavern",
    opening:
      "Rain hammers the shutters of the Rusty Anchor Tavern, and the fire spits as if it, too, is nervous. Three weeks ago Marcus, the traveling merchant who never missed a market day, walked into the Dark Forest with a cart of wares and did not walk out. His family has pooled their savings into a reward, and the notice pinned beside the bar is already curling at the edges. The barkeep watches your party over a chipped mug. A hooded stranger in the corner has stopped pretending to drink and is listening instead. Somewhere beyond the village the forest waits, patient and dark. Whatever took Marcus has had plenty of time to settle in. What do you do?",
    suggestions: ["Ask the barkeep about Marcus", "Read the reward notice", "Approach the hooded stranger"],
  },
  {
    id: "sunken-bell",
    title: "The Sunken Bell",
    goal: "Silence the sunken bell of Saltmere.",
    start: "Saltmere Docks",
    opening:
      "Fog clings to the planks of Saltmere Docks, and the water below is far too still. Every night for a week, a bell has tolled from the bottom of the lake, where a chapel drowned a century ago. Each morning, another villager's boots are found at the shore, set neatly side by side. The fishermen have stopped fishing. The harbor warden grips a lantern and tells you the village will pay anything to end it, though she will not look at the water as she says so. Tonight, the bell will ring again, and your party is standing where the waves lap closest. Something beneath the surface is calling, and it knows your names. What do you do?",
    suggestions: ["Question the harbor warden", "Examine the abandoned boots", "Wait at the shore for the bell"],
  },
  {
    id: "ember-crown",
    title: "The Ember Crown",
    goal: "Recover the Ember Crown and return it to the Temple of Cinders.",
    start: "The Ashfall Outpost",
    opening:
      "Ash drifts like grey snow over the Ashfall Outpost, and the ground gives a low, restless shudder beneath your boots. Six nights ago the Ember Crown was stolen from the Temple of Cinders, and ever since, the mountain above has been waking: smoke on the peak, glowing seams in the rock, birds fleeing south. The temple's last priest pleads with your party to find the thief before the mountain burns itself awake. A single set of bootprints leads out of the outpost toward the cracked foothills, and the ash is already covering them. Time is running out, and the crown is hotter the longer it is gone. What do you do?",
    suggestions: ["Speak with the priest", "Follow the bootprints", "Search the temple's empty vault"],
  },
];

export const campaignById = (id: string): Campaign | undefined => CAMPAIGNS.find((c) => c.id === id);

// The goal can't be reached sooner, however well the party does
export const MIN_ROUNDS_TO_WIN = 8;

export const isDown = (c: Character): boolean => c.hp <= 0;

// --- Enemies ---
export interface Enemy {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
}
export interface Scene {
  enemies: Enemy[];
  nextId: number;
}

export const MAX_NEW_ENEMIES = 3;
export const MAX_ENEMIES = 5;
export const ENEMY_HP_MIN = 4;
export const ENEMY_HP_MAX = 40;

export const emptyScene = (): Scene => ({ enemies: [], nextId: 1 });

// Model output is untrusted: clean names, clamp HP, and cap how many enemies exist
export function addEnemies(scene: Scene, raw: { name: unknown; hp: unknown }[]): Scene {
  const enemies = [...scene.enemies];
  let nextId = scene.nextId;
  let added = 0;
  for (const r of raw) {
    if (added >= MAX_NEW_ENEMIES || enemies.length >= MAX_ENEMIES) break;
    const name = typeof r?.name === "string" ? r.name.trim().replace(/\s+/g, " ").slice(0, 40) : "";
    if (!name) continue;
    const hp = Number.isFinite(r.hp) ? Math.min(ENEMY_HP_MAX, Math.max(ENEMY_HP_MIN, Math.round(r.hp as number))) : 10;
    enemies.push({ id: `E${nextId++}`, name, hp, maxHp: hp });
    added++;
  }
  return { enemies, nextId };
}

export const removeEnemies = (scene: Scene, ids: string[]): Scene => ({
  ...scene,
  enemies: scene.enemies.filter((e) => !ids.includes(e.id)),
});

export interface AttackResult extends CheckResult {
  hit: boolean;
  crit: boolean;
  damage: number;
  defeated: boolean;
}

// Pure: the caller applies the damage to the scene
export function resolveAttack(
  character: Character,
  stat: Stat,
  rawDc: number,
  d20: number,
  enemy: Enemy,
  rollDamageDie: () => number
): AttackResult {
  const check = resolveCheck(character, stat, rawDc, d20);
  const crit = d20 === 20;
  const hit = d20 !== 1 && (crit || check.success);
  const damage = hit ? rollDamageDie() + (crit ? rollDamageDie() : 0) + Math.max(0, check.bonus) : 0;
  return { ...check, success: hit, hit, crit: hit && crit, damage, defeated: hit && enemy.hp - damage <= 0 };
}

// --- Enemy attacks: the server rolls them, the model only narrates ---
export const enemyAttackBonus = (enemy: Enemy): number => 2 + Math.floor(enemy.maxHp / 10);
export const enemyDamageDie = (enemy: Enemy): number =>
  enemy.maxHp <= 10 ? 4 : enemy.maxHp <= 20 ? 6 : enemy.maxHp <= 30 ? 8 : 10;
export const defenseOf = (character: Character): number => 10 + character.stats.dex;

export interface EnemyAttackResult {
  d20: number;
  bonus: number;
  total: number;
  defense: number;
  hit: boolean;
  crit: boolean;
  damage: number;
}

// Pure: the caller applies the damage
export function resolveEnemyAttack(enemy: Enemy, target: Character, d20: number, rollDamageDie: () => number): EnemyAttackResult {
  const bonus = enemyAttackBonus(enemy);
  const total = d20 + bonus;
  const defense = defenseOf(target);
  const crit = d20 === 20;
  const hit = d20 !== 1 && (crit || total >= defense);
  const damage = hit ? rollDamageDie() + (crit ? rollDamageDie() : 0) : 0;
  return { d20, bonus, total, defense, hit, crit: hit && crit, damage };
}

// The one place that decides a win; later phases add their conditions
// roundSucceeded: some action this round needed no roll or passed its roll. The live model
// declared wins in rounds where every roll failed, so a failed round can't end the quest.
export const isQuestWon = (questComplete: boolean, rounds: number, livingEnemies: number, roundSucceeded: boolean): boolean =>
  questComplete && roundSucceeded && rounds >= MIN_ROUNDS_TO_WIN && livingEnemies === 0;

// --- Progression: XP, levels, gold and the shop ---
export const XP_PER_ENEMY_HP = 5;
export const XP_CHECK = 10;
export const XP_CHECK_MIN_DC = 12;
export const XP_QUEST = 200;

// Total XP to reach level n: 100 for level 2, 300 for 3, 600 for 4
export const xpForLevel = (n: number): number => 50 * n * (n - 1);

// A level-up raises max HP and heals by the same amount, but never revives a downed character
export function awardXp(character: Character, amount: number): { character: Character; levelsGained: number } {
  let { level, maxHp, hp } = character;
  const xp = character.xp + Math.max(0, Math.floor(amount));
  const gain = CLASSES[character.cls].hpPerLevel;
  while (xp >= xpForLevel(level + 1)) {
    level++;
    maxHp += gain;
    if (!isDown(character)) hp += gain;
  }
  return { character: { ...character, xp, level, maxHp, hp: Math.min(hp, maxHp) }, levelsGained: level - character.level };
}

export const POTION = "Healing Potion";
export const POTION_HEAL = 10;
export const SHOP: Record<string, { name: string; price: number }> = {
  potion: { name: POTION, price: 15 },
  torch: { name: "Torch", price: 2 },
  rope: { name: "Rope", price: 5 },
  antidote: { name: "Antidote", price: 10 },
};
export const SHOP_LIST = Object.entries(SHOP).map(([id, item]) => ({ id, ...item }));

export type ItemResult =
  | { ok: true; character: Character; text: string }
  | { ok: false; code: "ITEM_UNKNOWN" | "NOT_ENOUGH_GOLD" | "INVENTORY_FULL" | "DOWNED" | "NO_POTION" | "FULL_HP"; error: string };

export function buyItem(character: Character, itemId: unknown): ItemResult {
  if (typeof itemId !== "string" || !Object.hasOwn(SHOP, itemId)) {
    return { ok: false, code: "ITEM_UNKNOWN", error: "The shop doesn't sell that." };
  }
  const { name, price } = SHOP[itemId];
  if (character.gold < price) return { ok: false, code: "NOT_ENOUGH_GOLD", error: `${name} costs ${price} gold.` };
  if (character.inventory.length >= MAX_ITEMS) return { ok: false, code: "INVENTORY_FULL", error: "You can't carry any more." };
  return {
    ok: true,
    character: { ...character, gold: character.gold - price, inventory: [...character.inventory, name] },
    text: `${character.name} buys ${name} for ${price} gold.`,
  };
}

export function drinkPotion(character: Character): ItemResult {
  if (isDown(character)) return { ok: false, code: "DOWNED", error: "You're unconscious. A teammate can help you back up." };
  const i = character.inventory.findIndex((item) => item.toLowerCase() === POTION.toLowerCase());
  if (i < 0) return { ok: false, code: "NO_POTION", error: "You have no Healing Potion." };
  if (character.hp >= character.maxHp) return { ok: false, code: "FULL_HP", error: "You're already at full HP." };
  const hp = Math.min(character.maxHp, character.hp + POTION_HEAL);
  return {
    ok: true,
    character: { ...character, hp, inventory: character.inventory.filter((_, n) => n !== i) },
    text: `${character.name} drinks a ${POTION} (+${hp - character.hp} HP).`,
  };
}
