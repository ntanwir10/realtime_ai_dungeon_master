import { getClient } from "./redisClient.js";
import OpenAI from "openai";

// Initialize OpenAI for embeddings
let openai: OpenAI | null = null;
try {
  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey) {
    // Embeddings run inside a player's turn, so don't let them hang (SDK default is 10 min)
    openai = new OpenAI({ apiKey, timeout: 15_000, maxRetries: 1 });
    console.log("✅ OpenAI initialized for lore embeddings");
  }
} catch (error) {
  console.error("❌ Failed to initialize OpenAI for lore:", error);
}

// Lore interface
export interface Lore {
  id: string;
  type: string; // 'character', 'location', 'item', 'world_rule', 'quest'
  title: string;
  content: string;
  embedding: number[];
  tags: string[];
  created_at: number;
  updated_at: number;
}

// Generate embedding for text
export async function generateEmbedding(text: string): Promise<number[]> {
  if (!openai) {
    throw new Error("OpenAI not initialized for embeddings");
  }

  try {
    const response = await openai.embeddings.create({
      model: "text-embedding-3-small",
      input: text,
      encoding_format: "float",
    });

    return response.data[0].embedding;
  } catch (error) {
    console.error("❌ Failed to generate embedding:", error);
    throw new Error(
      `Failed to generate embedding: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}

// Create lore entry
export async function createLoreEntry(
  type: string,
  title: string,
  content: string,
  tags: string[] = []
): Promise<string> {
  try {
    const client = await getClient();
    const embedding = await generateEmbedding(`${title}: ${content}`);
    const id = `${type}_${Date.now()}_${Math.random()
      .toString(36)
      .substr(2, 9)}`;

    const lore: Lore = {
      id,
      type,
      title,
      content,
      embedding,
      tags,
      created_at: Date.now(),
      updated_at: Date.now(),
    };

    // Store in Redis using JSON
    await client.json.set(`lore:${id}`, "$", lore as any);

    // Add to type index
    await client.sAdd(`lore:type:${type}`, id);

    // Add to tags index
    for (const tag of tags) {
      await client.sAdd(`lore:tag:${tag}`, id);
    }

    console.log(`✅ Created lore entry: ${id}`);
    return id;
  } catch (error) {
    console.error("❌ Failed to create lore entry:", error);
    throw new Error(
      `Failed to create lore entry: ${
        error instanceof Error ? error.message : "Unknown error"
      }`
    );
  }
}

// Vector index over the lore JSON documents (Redis 8 / Redis Stack search module).
// Replaces scanning every lore key and computing cosine similarity in the app.
const LORE_INDEX = "idx:lore";
const EMBEDDING_DIM = 1536; // text-embedding-3-small

export async function ensureLoreIndex(): Promise<void> {
  const client = getClient();
  try {
    await client.ft.info(LORE_INDEX);
  } catch {
    // Only JSON documents are indexed, so the lore:type:* / lore:tag:* sets are skipped
    await client.ft.create(
      LORE_INDEX,
      {
        "$.embedding": {
          type: "VECTOR",
          AS: "embedding",
          ALGORITHM: "FLAT",
          TYPE: "FLOAT32",
          DIM: EMBEDDING_DIM,
          DISTANCE_METRIC: "COSINE",
        },
        "$.type": { type: "TAG", AS: "type" },
      },
      { ON: "JSON", PREFIX: "lore:" }
    );
    console.log(`✅ Created lore vector index ${LORE_INDEX}`);
  }
}

// All lore entries, read through the index instead of scanning KEYS
export async function getAllLore(): Promise<Lore[]> {
  const result = await getClient().ft.search(LORE_INDEX, "*", {
    LIMIT: { from: 0, size: 1000 },
    RETURN: ["$"],
  });
  return result.documents.map(({ value }) => JSON.parse(String(value["$"])) as Lore);
}

// Nearest lore entries to the query (KNN on the vector index), optionally of one type
export async function searchLoreBySimilarity(
  query: string,
  limit: number = 5,
  type?: string
): Promise<Pick<Lore, "type" | "title" | "content">[]> {
  try {
    const embedding = await generateEmbedding(query);
    const filter = type ? `(@type:{${type.replace(/[^\w]/g, "")}})` : "*";
    const result = await getClient().ft.search(
      LORE_INDEX,
      `${filter}=>[KNN ${limit} @embedding $vec AS score]`,
      {
        PARAMS: { vec: Buffer.from(new Float32Array(embedding).buffer) },
        SORTBY: "score",
        DIALECT: 2,
        RETURN: ["$.type", "$.title", "$.content"],
      }
    );
    return result.documents.map(({ value }) => ({
      type: String(value["$.type"]),
      title: String(value["$.title"]),
      content: String(value["$.content"]),
    }));
  } catch (error) {
    console.error("❌ Failed to search lore:", error);
    return [];
  }
}

// Get lore by type
export async function getLoreByType(type: string): Promise<Lore[]> {
  try {
    const client = await getClient();
    const loreIds = await client.sMembers(`lore:type:${type}`);
    const loreEntries: Lore[] = [];

    for (const id of loreIds) {
      try {
        const loreData = await client.json.get(`lore:${id}`);
        if (loreData) {
          loreEntries.push(loreData as unknown as Lore);
        }
      } catch (error) {
        console.warn(`⚠️ Failed to get lore entry ${id}:`, error);
      }
    }

    return loreEntries;
  } catch (error) {
    console.error("❌ Failed to get lore by type:", error);
    return [];
  }
}

// Update lore entry
export async function updateLoreEntry(
  id: string,
  updates: Partial<{ title: string; content: string; tags: string[] }>
): Promise<boolean> {
  try {
    const client = await getClient();
    const loreData = await client.json.get(`lore:${id}`);

    if (!loreData) {
      return false;
    }

    const lore = loreData as unknown as Lore;

    // Update fields
    if (updates.title) lore.title = updates.title;
    if (updates.content) lore.content = updates.content;
    if (updates.tags) lore.tags = updates.tags;

    // Regenerate embedding if content changed
    if (updates.content) {
      lore.embedding = await generateEmbedding(
        `${lore.title}: ${lore.content}`
      );
    }

    lore.updated_at = Date.now();

    // Update in Redis
    await client.json.set(`lore:${id}`, "$", lore as any);

    console.log(`✅ Updated lore entry: ${id}`);
    return true;
  } catch (error) {
    console.error("❌ Failed to update lore entry:", error);
    return false;
  }
}

// Delete lore entry
export async function deleteLoreEntry(id: string): Promise<boolean> {
  try {
    const client = await getClient();

    // Get lore data to remove from indexes
    const loreData = await client.json.get(`lore:${id}`);
    if (loreData) {
      const lore = loreData as unknown as Lore;

      // Remove from type index
      await client.sRem(`lore:type:${lore.type}`, id);

      // Remove from tag indexes
      for (const tag of lore.tags) {
        await client.sRem(`lore:tag:${tag}`, id);
      }
    }

    // Delete the lore entry
    await client.del(`lore:${id}`);

    console.log(`✅ Deleted lore entry: ${id}`);
    return true;
  } catch (error) {
    console.error("❌ Failed to delete lore entry:", error);
    return false;
  }
}

// Initialize default lore
export async function initializeDefaultLore(): Promise<void> {
  try {
    const client = await getClient();
    await ensureLoreIndex();

    // Check if lore already exists
    const existingKeys = await client.keys("lore:*");
    const loreKeys = existingKeys.filter(
      (key) =>
        key.startsWith("lore:") &&
        !key.includes(":type:") &&
        !key.includes(":tag:")
    );

    // Create only the defaults that are missing, so a first run that failed part-way
    // (e.g. an OpenAI error) is completed on the next start instead of skipped forever
    const existingTitles = new Set<string>();
    for (const key of loreKeys) {
      const lore = (await client.json.get(key)) as unknown as Lore | null;
      if (lore?.title) existingTitles.add(lore.title);
    }
    const create = (type: string, title: string, content: string, tags: string[]) =>
      existingTitles.has(title)
        ? Promise.resolve("")
        : createLoreEntry(type, title, content, tags);

    console.log(`🔄 Checking default lore (${existingTitles.size} entries present)...`);

    // World Rules
    await create(
      "world_rule",
      "Magic System",
      "Magic in this world is based on elemental forces. There are four primary elements: Fire, Water, Earth, and Air. Magic users can combine these elements to create powerful spells. Magic requires concentration and can be exhausting to use.",
      ["magic", "elements", "spells", "concentration"]
    );

    await create(
      "world_rule",
      "Combat System",
      "Combat is turn-based and tactical. Characters have health points (HP) and can use various weapons and armor. Critical hits deal double damage, and armor reduces incoming damage. Special abilities can be used once per combat encounter.",
      ["combat", "health", "weapons", "armor", "critical"]
    );

    // Characters
    await create(
      "character",
      "Eldric the Wise",
      "An ancient wizard who lives in a tower on the outskirts of the village. He is known for his wisdom and knowledge of ancient magic. He often helps travelers with advice and occasionally teaches magic to worthy students. He has a long white beard and always carries a staff with a glowing crystal.",
      ["wizard", "wise", "magic", "tower", "ancient"]
    );

    await create(
      "character",
      "Captain Thorne",
      "The captain of the village guard. A stern but fair leader who protects the village from bandits and monsters. He is skilled with a sword and shield, and his men respect him greatly. He has a scar across his left cheek from an old battle.",
      ["guard", "captain", "sword", "shield", "leader", "stern"]
    );

    // Locations
    await create(
      "location",
      "The Rusty Anchor Tavern",
      "A cozy tavern in the center of the village. The walls are decorated with fishing nets and old maps. The tavern serves the best ale in the region and is a popular gathering place for locals and travelers. The owner, Greta, is friendly and always has a story to tell.",
      ["tavern", "ale", "village", "gathering", "friendly"]
    );

    await create(
      "location",
      "The Dark Forest",
      "A mysterious forest that surrounds the village. The trees are tall and ancient, and the canopy blocks most sunlight. Strange sounds can be heard at night, and locals say the forest is home to magical creatures. Few dare to venture deep into its depths.",
      ["forest", "dark", "mysterious", "magical", "dangerous"]
    );

    // Items
    await create(
      "item",
      "Healing Potion",
      "A red liquid that glows faintly. When consumed, it restores health and can cure minor wounds. Made from rare herbs found in the Dark Forest. Each potion can heal 10-20 health points depending on the quality.",
      ["potion", "healing", "health", "herbs", "red"]
    );

    await create(
      "item",
      "Magic Scroll",
      "An ancient parchment inscribed with magical runes. When read aloud, it can cast a spell once before the runes fade. The scrolls are rare and valuable, often found in ancient ruins or sold by traveling merchants.",
      ["scroll", "magic", "runes", "spell", "ancient", "rare"]
    );

    // Quests
    await create(
      "quest",
      "The Missing Merchant",
      "A traveling merchant named Marcus has gone missing while traveling through the Dark Forest. His family is offering a reward for anyone who can find him or discover what happened to him. The quest involves investigating the forest and following clues.",
      ["quest", "missing", "merchant", "forest", "investigation", "reward"]
    );

    console.log("✅ Default lore initialized successfully");
  } catch (error) {
    console.error("❌ Failed to initialize default lore:", error);
  }
}

// Get contextual lore for AI prompts
export async function getContextualLore(
  command: string,
  gameHistory: string[],
  limit: number = 3
): Promise<string> {
  try {
    // Create a context string from command and recent history
    const context = `${command} ${gameHistory.slice(-3).join(" ")}`;

    // Search for relevant lore
    const relevantLore = await searchLoreBySimilarity(context, limit);

    if (relevantLore.length === 0) {
      return "";
    }

    // Format lore for AI prompt
    const loreContext = relevantLore
      .map(
        (lore) => `${lore.type.toUpperCase()}: ${lore.title}\n${lore.content}`
      )
      .join("\n\n");

    return `\n\nRELEVANT WORLD KNOWLEDGE:\n${loreContext}\n\n`;
  } catch (error) {
    console.error("❌ Failed to get contextual lore:", error);
    return "";
  }
}
