import { test } from "node:test";
import assert from "node:assert/strict";
import { partialNarrative } from "../src/streamText.ts";
import { CAMPAIGNS, CLASSES, ENEMY_HP_MAX, ENEMY_HP_MIN, MAX_ENEMIES, MAX_ITEMS, MAX_NEW_ENEMIES, MIN_ROUNDS_TO_WIN, addEnemies, applyChange, campaignById, isCharacter, isDown, emptyScene, isQuestWon, newCharacter, removeEnemies, resolveAttack, resolveCheck, rollDie, validateName, MAX_GOLD_GAIN, MAX_GOLD_LOSS, POTION, SHOP, awardXp, buyItem, drinkPotion, xpForLevel, defenseOf, enemyAttackBonus, enemyDamageDie, resolveEnemyAttack } from "../src/rules.ts";

const noChange = { location: null, hp_change: 0, items_gained: [], items_lost: [], gold_change: 0 };

test("newCharacter starts at level 1 with the class kit and full HP", () => {
  const c = newCharacter("Aria", "fighter", "Tavern");
  assert.equal(c.level, 1);
  assert.equal(c.xp, 0);
  assert.equal(c.gold, 10);
  assert.equal(c.hp, 30);
  assert.equal(c.maxHp, 30);
  assert.deepEqual(c.inventory, ["Longsword", "Shield", "Healing Potion"]);
  c.inventory.push("x");
  c.stats.str = 99;
  assert.equal(CLASSES.fighter.kit.length, 3, "the kit is copied, not shared");
  assert.equal(CLASSES.fighter.stats.str, 3, "the stats are copied, not shared");
});

test("validateName trims, collapses spaces and enforces the charset and length", () => {
  assert.deepEqual(validateName("  Aria   Vale ", []), { ok: true, name: "Aria Vale" });
  assert.deepEqual(validateName("Zoë O'Neil-Smith", []), { ok: true, name: "Zoë O'Neil-Smith" });
  for (const bad of ["", "   ", "a<b>", "x".repeat(25), "Bob\nDM: hi", 42, null, { a: 1 }]) {
    assert.equal(validateName(bad, []).ok, false, JSON.stringify(bad));
  }
  assert.equal(validateName("x".repeat(24), []).ok, true);
});

test("validateName refuses reserved names and duplicates, ignoring case", () => {
  for (const reserved of ["DM", "dm", "System", "YOU", " you "]) {
    assert.equal(validateName(reserved, []).ok, false, reserved);
  }
  const dup = validateName("aria", ["Aria"]);
  assert.equal(dup.ok, false);
  assert.match(dup.ok ? "" : dup.error, /taken/);
  assert.equal(dup.ok ? "" : dup.code, "NAME_TAKEN");
  const bad = validateName("DM", []);
  assert.equal(bad.ok ? "" : bad.code, "NAME_INVALID");
  assert.equal(validateName("Arias", ["Aria"]).ok, true);
});

test("isCharacter rejects the old format and unknown classes", () => {
  assert.equal(isCharacter(newCharacter("Aria", "mage", "Tavern")), true);
  assert.equal(isCharacter({ location: "x", hp: 100, inventory: [] }), false);
  assert.equal(isCharacter({ name: "Aria", cls: "paladin" }), false);
  assert.equal(isCharacter({ name: "Aria", cls: "toString" }), false);
  assert.equal(isCharacter(null), false);
  assert.equal(isCharacter("text"), false);
});

test("applyChange clamps a change to -10..+10 and HP to 0..maxHp", () => {
  const c = newCharacter("Aria", "mage", "Tavern"); // 20 HP
  assert.equal(applyChange(c, { ...noChange, hp_change: 50 }).hp, 20, "capped at maxHp");
  assert.equal(applyChange(c, { ...noChange, hp_change: -50 }).hp, 10, "damage is capped at 10");
  assert.equal(applyChange({ ...c, hp: 5 }, { ...noChange, hp_change: -50 }).hp, 0);
  assert.equal(applyChange({ ...c, hp: 5 }, { ...noChange, hp_change: 50 }).hp, 15, "healing is capped at 10");
  assert.equal(applyChange(c, { ...noChange, hp_change: -5 }).hp, 15);
  assert.equal(applyChange(c, { ...noChange, hp_change: -2.6 }).hp, 17, "rounded");
});

test("applyChange gains at most 2 items per change", () => {
  const c = newCharacter("Aria", "mage", "Tavern");
  const got = applyChange(c, { ...noChange, items_gained: ["a", "b", "c", "d", "e"] });
  assert.deepEqual(got.inventory.slice(3), ["a", "b"]);
});

test("rollDie stays within 1..sides for any rng output", () => {
  assert.equal(rollDie(20, () => 0), 1);
  assert.equal(rollDie(20, () => 0.999999), 20);
  assert.equal(rollDie(6, () => 0.5), 4);
  for (let i = 0; i < 200; i++) {
    const r = rollDie(20);
    assert.ok(Number.isInteger(r) && r >= 1 && r <= 20);
  }
});

test("resolveCheck adds the stat and a level bonus at 3 and 6, and compares with the DC", () => {
  const c = newCharacter("Aria", "fighter", "Tavern"); // STR +3, DEX +1
  assert.deepEqual(resolveCheck(c, "str", 15, 12), { stat: "str", dc: 15, d20: 12, bonus: 3, total: 15, success: true });
  assert.equal(resolveCheck(c, "dex", 15, 12).success, false);
  assert.equal(resolveCheck(c, "int", 10, 11).total, 10, "a negative stat subtracts");
  assert.equal(resolveCheck({ ...c, level: 2 }, "str", 10, 10).bonus, 3);
  assert.equal(resolveCheck({ ...c, level: 3 }, "str", 10, 10).bonus, 4);
  assert.equal(resolveCheck({ ...c, level: 6 }, "str", 10, 10).bonus, 5);
});

test("resolveCheck clamps the DC to 5..30 and defaults a non-finite DC to 10", () => {
  const c = newCharacter("Aria", "fighter", "Tavern");
  assert.equal(resolveCheck(c, "str", 1, 10).dc, 5);
  assert.equal(resolveCheck(c, "str", -40, 10).dc, 5);
  assert.equal(resolveCheck(c, "str", 99, 10).dc, 30);
  assert.equal(resolveCheck(c, "str", NaN, 10).dc, 10);
  assert.equal(resolveCheck(c, "str", Infinity, 10).dc, 10);
  assert.equal(resolveCheck(c, "str", undefined as unknown as number, 10).dc, 10);
});

test("applyChange loses one copy per reported loss and caps the inventory", () => {
  const c = { ...newCharacter("Aria", "rogue", "Tavern"), inventory: ["Key", "key", "Rope"] };
  const lost = applyChange(c, { ...noChange, items_lost: ["KEY", "missing"] });
  assert.deepEqual(lost.inventory, ["key", "Rope"]);
  const full = { ...c, inventory: Array.from({ length: MAX_ITEMS }, (_, i) => `old${i}`) };
  const many = applyChange(full, { ...noChange, items_gained: [" item0 ", "item1"] });
  assert.equal(many.inventory.length, MAX_ITEMS);
  assert.equal(many.inventory.at(-1), "item1");
  assert.equal(many.inventory[0], "old2", "the oldest items fall off");
  assert.equal(applyChange(c, { ...noChange, items_gained: ["y".repeat(100)] }).inventory.at(-1)?.length, 60);
  assert.equal(applyChange(c, { ...noChange, location: "  The Cave " }).location, "The Cave");
});

test("campaigns have unique ids, a goal, a start and three suggestions", () => {
  assert.equal(CAMPAIGNS.length, 3);
  assert.equal(new Set(CAMPAIGNS.map((c) => c.id)).size, CAMPAIGNS.length);
  for (const c of CAMPAIGNS) {
    for (const field of [c.id, c.title, c.goal, c.start, c.opening]) assert.ok(field.trim());
    assert.equal(c.suggestions.length, 3);
    assert.ok(c.suggestions.every((x) => x.trim()));
  }
});

test("campaignById finds a campaign and nothing else", () => {
  assert.equal(campaignById("sunken-bell")?.title, "The Sunken Bell");
  assert.equal(campaignById("nope"), undefined);
  assert.equal(campaignById("__proto__"), undefined);
});

test("isDown at 0 HP, and a win needs the goal and enough rounds", () => {
  const c = newCharacter("Aria", "mage", "Tavern");
  assert.equal(isDown(c), false);
  assert.equal(isDown({ ...c, hp: 0 }), true);
  assert.equal(isQuestWon(true, MIN_ROUNDS_TO_WIN, 0, true), true);
  assert.equal(isQuestWon(true, MIN_ROUNDS_TO_WIN, 0, false), false, "a round where every roll failed can't end the quest");
  assert.equal(isQuestWon(true, MIN_ROUNDS_TO_WIN - 1, 0, true), false);
  assert.equal(isQuestWon(false, 99, 0, true), false);
  assert.equal(isQuestWon(true, MIN_ROUNDS_TO_WIN, 1, true), false, "living enemies block the win");
});

test("addEnemies clamps HP, cleans names, caps new and living enemies, and numbers ids across calls", () => {
  const s = addEnemies(emptyScene(), [
    { name: "  Cave   Rat ", hp: 1 },
    { name: "Troll", hp: 999 },
    { name: "Wolf", hp: Number.NaN },
    { name: "Extra", hp: 10 },
    { name: "x".repeat(60), hp: 6.6 },
  ]);
  assert.deepEqual(s.enemies.map((e) => [e.id, e.name, e.hp, e.maxHp]), [["E1", "Cave Rat", ENEMY_HP_MIN, ENEMY_HP_MIN], ["E2", "Troll", ENEMY_HP_MAX, ENEMY_HP_MAX], ["E3", "Wolf", 10, 10]]);
  assert.equal(MAX_NEW_ENEMIES, 3);
  const more = addEnemies(s, [{ name: "  ", hp: 9 }, { name: "x".repeat(60), hp: 6.6 }, { name: "Bat", hp: 5 }, { name: "Over", hp: 5 }]);
  assert.equal(more.enemies.length, MAX_ENEMIES, "never more than 5 alive");
  assert.deepEqual(more.enemies.slice(3).map((e) => [e.id, e.name.length, e.hp]), [["E4", 40, 7], ["E5", 3, 5]], "blank names dropped, ids go on");
  assert.equal(s.enemies.length, 3, "the input scene is untouched");
  assert.equal(removeEnemies(more, ["E2", "E9"]).enemies.length, 4);
  assert.equal(addEnemies(removeEnemies(more, ["E1"]), [{ name: "New", hp: 5 }]).enemies.at(-1)?.id, "E6");
});

test("resolveAttack: natural 1 misses, natural 20 crits with two dice, damage bonus is never negative", () => {
  const fighter = newCharacter("Aria", "fighter", "Tavern"); // STR +3
  const mage = newCharacter("Ila", "mage", "Tavern"); // STR -1
  const enemy = { id: "E1", name: "Goblin", hp: 8, maxHp: 8 };
  const die = (...rolls: number[]) => () => rolls.shift() ?? 0;
  const strong = { ...fighter, stats: { ...fighter.stats, str: 10 } };
  const one = resolveAttack(strong, "str", 5, 1, enemy, die(8));
  assert.deepEqual([one.total > one.dc, one.hit, one.damage], [true, false, 0], "a natural 1 misses even when the total beats the DC");
  const low = resolveAttack(mage, "str", 30, 20, enemy, die(5, 4));
  assert.deepEqual([low.hit, low.crit, low.damage], [true, true, 9], "a natural 20 beats any DC, two dice, bonus floored at 0");
  const hit = resolveAttack(fighter, "str", 12, 12, enemy, die(5));
  assert.deepEqual([hit.hit, hit.crit, hit.damage, hit.defeated], [true, false, 8, true], "defeated at exactly 0 HP");
  const survive = resolveAttack(fighter, "str", 12, 12, enemy, die(4));
  assert.deepEqual([survive.damage, survive.defeated], [7, false]);
  const miss = resolveAttack(fighter, "str", 20, 10, enemy, die(8));
  assert.deepEqual([miss.hit, miss.damage, miss.defeated], [false, 0, false]);
});

test("partialNarrative: empty until the narrative value starts", () => {
  for (const b of ["", "{", '{"narr', '{"narrative"', '{"narrative":', '{"narrative" :  ']) assert.equal(partialNarrative(b), "", b);
  assert.equal(partialNarrative('{"narrative":"'), "");
});

test("partialNarrative: returns what is complete so far, and the whole value once it ends", () => {
  assert.equal(partialNarrative('{"narrative": "The dra'), "The dra");
  assert.equal(partialNarrative('{"narrative":"Done.","changes":[{"narrative":"x"}'), "Done.");
});

test("partialNarrative: decodes escapes and stops before an incomplete one", () => {
  assert.equal(partialNarrative('{"narrative":"a\\"b\\\\c\\/d\\ne\\tf\\rg\\bh\\fi"'), 'a"b\\c/d\ne\tf\rg\bh\fi');
  assert.equal(partialNarrative('{"narrative":"abc\\'), "abc");
  assert.equal(partialNarrative('{"narrative":"abc\\u00'), "abc");
  assert.equal(partialNarrative('{"narrative":"abc\\u00e'), "abc");
  assert.equal(partialNarrative('{"narrative":"caf\\u00e9!'), "café!");
  assert.equal(partialNarrative('{"narrative":"quote \\"in'), 'quote "in');
});

test("partialNarrative: a surrogate pair is shown whole or not at all", () => {
  assert.equal(partialNarrative('{"narrative":"hi \\ud83d'), "hi ");
  assert.equal(partialNarrative('{"narrative":"hi \\ud83d\\ude0'), "hi ");
  assert.equal(partialNarrative('{"narrative":"hi \\ud83d\\ude00 ok'), "hi \u{1F600} ok");
});

test("partialNarrative: every prefix of a real reply is a prefix of the decoded narrative", () => {
  const narrative = 'He said "go"\n\\ then left \u00e9 \u{1F600}';
  const json = JSON.stringify({ narrative, changes: [], suggestions: ["a"] });
  let last = "";
  for (let i = 0; i <= json.length; i++) {
    const text = partialNarrative(json.slice(0, i));
    assert.ok(narrative.startsWith(text), `prefix ${i}`);
    assert.ok(text.length >= last.length, "never shrinks");
    last = text;
  }
  assert.equal(last, narrative);
});

test("xpForLevel: level 2 at 100, 3 at 300, 4 at 600", () => {
  assert.deepEqual([1, 2, 3, 4].map(xpForLevel), [0, 100, 300, 600]);
});

test("awardXp: adds XP, levels up once or several times, and raises max HP and HP by the class amount", () => {
  const c = newCharacter("Aria", "fighter", "Tavern");
  assert.deepEqual(awardXp(c, 40), { character: { ...c, xp: 40 }, levelsGained: 0 });
  const hurt = { ...c, hp: 10, xp: 90 };
  const one = awardXp(hurt, 10);
  assert.equal(one.levelsGained, 1);
  assert.deepEqual([one.character.level, one.character.xp, one.character.maxHp, one.character.hp], [2, 100, 36, 16]);
  const many = awardXp(newCharacter("Mo", "mage", "Tavern"), 600);
  assert.deepEqual([many.levelsGained, many.character.level, many.character.maxHp, many.character.hp], [3, 4, 32, 32]);
  assert.equal(awardXp(c, -5).character.xp, 0, "XP never goes down");
});

test("awardXp: a level-up doesn't revive a downed character", () => {
  const down = { ...newCharacter("Aria", "rogue", "Tavern"), hp: 0 };
  const r = awardXp(down, 100);
  assert.deepEqual([r.levelsGained, r.character.level, r.character.maxHp, r.character.hp], [1, 2, 29, 0]);
});

test("applyChange: gold is clamped to -20..+30 and never goes below 0", () => {
  const c = { ...newCharacter("Aria", "fighter", "Tavern"), gold: 25 };
  assert.equal(applyChange(c, { ...noChange, gold_change: 99 }).gold, 25 + MAX_GOLD_GAIN);
  assert.equal(applyChange(c, { ...noChange, gold_change: -50 }).gold, 25 - MAX_GOLD_LOSS);
  assert.equal(applyChange({ ...c, gold: 5 }, { ...noChange, gold_change: -50 }).gold, 0);
});

test("buyItem: unknown item, not enough gold, full inventory, and the success path", () => {
  const c = { ...newCharacter("Aria", "fighter", "Tavern"), gold: 20 };
  for (const bad of ["sword", "", 7, null, "__proto__", "toString"]) {
    const r = buyItem(c, bad);
    assert.equal(r.ok ? "" : r.code, "ITEM_UNKNOWN", String(bad));
  }
  const poor = buyItem({ ...c, gold: 14 }, "potion");
  assert.equal(poor.ok ? "" : poor.code, "NOT_ENOUGH_GOLD");
  const full = buyItem({ ...c, inventory: Array(MAX_ITEMS).fill("x") }, "rope");
  assert.equal(full.ok ? "" : full.code, "INVENTORY_FULL");
  const bought = buyItem(c, "potion");
  assert.ok(bought.ok);
  if (bought.ok) {
    assert.equal(bought.character.gold, 5);
    assert.deepEqual(bought.character.inventory, [...c.inventory, SHOP.potion.name]);
    assert.equal(bought.text, "Aria buys Healing Potion for 15 gold.");
  }
  assert.equal(c.gold, 20, "the original is untouched");
});

test("drinkPotion: downed, no potion, full HP, and the success path", () => {
  const c = { ...newCharacter("Aria", "fighter", "Tavern"), hp: 12 };
  const code = (r: ReturnType<typeof drinkPotion>) => (r.ok ? "" : r.code);
  assert.equal(code(drinkPotion({ ...c, hp: 0 })), "DOWNED");
  assert.equal(code(drinkPotion({ ...c, inventory: ["Rope"] })), "NO_POTION");
  assert.equal(code(drinkPotion({ ...c, hp: 30 })), "FULL_HP");
  const r = drinkPotion({ ...c, inventory: ["Rope", "healing potion", POTION] });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.character.hp, 22);
    assert.deepEqual(r.character.inventory, ["Rope", POTION], "one potion is used, matched ignoring case");
  }
  const near = drinkPotion({ ...c, hp: 25 });
  assert.ok(near.ok && near.character.hp === 30 && /\+5 HP/.test(near.text));
});

const foe = (maxHp: number) => ({ id: "E1", name: "Goblin", hp: maxHp, maxHp });

test("enemy attack bonus and damage die scale with max HP; defense is 10 + DEX", () => {
  assert.deepEqual([4, 9, 10, 11, 20, 30, 40].map((h) => enemyAttackBonus(foe(h))), [2, 2, 3, 3, 4, 5, 6]);
  assert.deepEqual([4, 10, 11, 20, 21, 30, 31, 40].map((h) => enemyDamageDie(foe(h))), [4, 4, 6, 6, 8, 8, 10, 10]);
  assert.equal(defenseOf(newCharacter("Aria", "rogue", "Tavern")), 13);
  assert.equal(defenseOf(newCharacter("Bram", "fighter", "Tavern")), 11);
});

test("resolveEnemyAttack: natural 1 misses, natural 20 crits with two dice, a hit at exactly the defense", () => {
  const target = newCharacter("Aria", "rogue", "Tavern"); // defense 13
  const goblin = foe(10); // +3
  let dice = 0;
  const die = () => (dice++, 4);
  const miss = resolveEnemyAttack(goblin, target, 1, die);
  assert.deepEqual([miss.hit, miss.crit, miss.damage, dice], [false, false, 0, 0], "a natural 1 misses and rolls no damage");
  const crit = resolveEnemyAttack(foe(1), target, 20, die);
  assert.deepEqual([crit.hit, crit.crit, crit.damage, dice], [true, true, 8, 2]);
  const exact = resolveEnemyAttack(goblin, target, 10, () => 3); // 10 + 3 = 13
  assert.deepEqual([exact.total, exact.defense, exact.hit, exact.damage], [13, 13, true, 3]);
  const short = resolveEnemyAttack(goblin, target, 9, () => 3);
  assert.deepEqual([short.hit, short.damage], [false, 0]);
});
