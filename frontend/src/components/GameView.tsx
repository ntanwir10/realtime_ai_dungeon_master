import { useEffect, useRef, useState, useCallback } from "react";
import io, { Socket } from "socket.io-client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

import { ThemeToggle } from "./theme-toggle";
import {
  ArrowLeft,
  Copy,
  CheckCircle,
  AlertCircle,
  Wifi,
  WifiOff,
  Trash2,
  Sparkles,
  BookOpen,
} from "lucide-react";
import StoryLog from "./StoryLog";
import ActionPanel from "./ActionPanel";
import PartyPanel from "./PartyPanel";
import QuestPanel from "./QuestPanel";
import ShopPanel from "./ShopPanel";
import { gainedItems, POTION, type Character, type ClassDef, type EnemyAttack, type LevelUp, type LogEntry, type Quest, type RoundInfo, type Roll, type Scene, type ShopItem } from "../types/game";
import { useToast } from "./useToast";
import { FadeInContainer } from "./AnimatedCard";
import { setLastSession, setOwnerToken } from "../lib/utils";

// Empty = same origin (nginx in production, the Vite proxy in development)
const API_URL = import.meta.env.VITE_API_URL || "";

// Socket connection with retry logic
let socket: Socket;

const createSocket = (): Socket => {
  // Keep retrying (backoff 1s up to socket.io's 5s cap) so players recover from a
  // backend restart without refreshing; the socket is created once per GameView.
  const options = { reconnection: true, reconnectionDelay: 1000, timeout: 20000 };
  // io("") would build a broken "http://" URL, so omit the URL for same origin
  return API_URL ? io(API_URL, options) : io(options);
};

interface HistoryEntry {
  playerId: string;
  action: string;
  text: string;
  name?: string;
  timestamp: number;
}

// Server errors that belong to the character form
const CREATE_ERROR_CODES = ["NAME_INVALID", "NAME_TAKEN", "CLASS_INVALID", "HAS_CHARACTER"];

// Logged rolls and enemy attacks come back as a JSON string
const parseList = <T,>(text: string): T[] => {
  try {
    const rolls = JSON.parse(text);
    return Array.isArray(rolls) ? rolls : [];
  } catch {
    return [];
  }
};

let nextEntryId = 0;

// Turns a logged or broadcast action into a story-log entry
const toEntry = (
  playerId: string,
  action: string,
  text: string,
  timestamp?: number,
  name?: string
): LogEntry => {
  const id = nextEntryId++;
  return action === "rolls"
    ? { id, playerId: "Dice", command: "", narrative: "", timestamp, rolls: parseList<Roll>(text) }
    : action === "enemy_attacks"
    ? { id, playerId: "Dice", command: "", narrative: "", timestamp, enemyAttacks: parseList<EnemyAttack>(text) }
    : action === "narrative"
    ? { id, playerId: "DM", command: "", narrative: text, timestamp }
    : action === "system"
    ? { id, playerId: "System", command: "", narrative: text, timestamp }
    : {
        id,
        playerId:
          name ?? (playerId === myPlayerId ? "You" : `Player ${playerId.slice(0, 4)}`),
        command: "action",
        narrative: text,
        timestamp,
      };
};

// A secret key per browser; the server turns it into a stable public player id, so you
// stay the same player (and keep your character) across refreshes and reconnects.
const PLAYER_KEY = "ai-dungeon-player-key";
const getPlayerKey = () => {
  let key = localStorage.getItem(PLAYER_KEY);
  if (!key) {
    // getRandomValues works on plain http too (randomUUID needs https or localhost)
    key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, "0")
    ).join("");
    localStorage.setItem(PLAYER_KEY, key);
  }
  return key;
};
let myPlayerId = ""; // set from game:joined

interface GameViewProps {
  sessionId: string; // an existing session id, or "new" to create one
  campaign?: string; // the campaign id a new session starts with
  onExit: () => void;
}

function GameView({ sessionId: requestedSession, campaign, onExit }: GameViewProps) {
  const [story, setStory] = useState<LogEntry[]>([]);
  // The DM's text so far; "" while narrating before the first chunk, null when not narrating
  const [streaming, setStreaming] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const myCharacterRef = useRef<Character | undefined>(undefined);
  const [sessionId, setSessionId] = useState(
    requestedSession === "new" ? "" : requestedSession
  );
  const [isConnected, setIsConnected] = useState(false);
  const [round, setRound] = useState<RoundInfo | null>(null);
  const [accepted, setAccepted] = useState(0); // see CommandInput
  const [error, setError] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [characters, setCharacters] = useState<Record<string, Character>>({});
  const [classes, setClasses] = useState<Record<string, ClassDef>>({});
  const [shop, setShop] = useState<ShopItem[]>([]);
  const [quest, setQuest] = useState<Quest | null>(null);
  const [scene, setScene] = useState<Scene>({ enemies: [] });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const { showError, showSuccess, showInfo, showWarning } = useToast();

  // Create the socket once; socket.io itself retries up to 5 times
  useEffect(() => {
    socket = createSocket();
    let retries = 0;
    // Keep only the last 50 entries to prevent memory issues
    const append = (entry: LogEntry) =>
      setStory((prevStory) => [...prevStory, entry].slice(-50));

    // Tells you what the DM just did to your character
    const announceChanges = (before: Character | undefined, after: Character) => {
      if (!before) return;
      const items = gainedItems(before.inventory, after.inventory);
      if (items.length) showSuccess(`You got: ${items.join(", ")}`);
      if (after.hp < before.hp) showWarning(`You lost ${before.hp - after.hp} HP`);
      else if (after.hp > before.hp) showSuccess(`You healed ${after.hp - before.hp} HP`);
      if (after.gold > before.gold) showSuccess(`You gained ${after.gold - before.gold} gold`);
      else if (after.gold < before.gold) showInfo(`You spent ${before.gold - after.gold} gold`);
    };

    // Socket event handlers with comprehensive error handling
    socket.on("connect", () => {
      console.log("✅ Connected to server");
      retries = 0;
      setIsConnected(true);
      setError("");
      showSuccess("Connected to game server");
    });

    socket.on("disconnect", (reason) => {
      console.log("❌ Disconnected from server:", reason);
      setIsConnected(false);
      setStreaming(null);
      setError("Connection lost. Attempting to reconnect...");
      showWarning("Connection lost. Attempting to reconnect...");
    });

    // One status banner (the error card) instead of a toast per retry
    socket.on("connect_error", (error) => {
      console.error("❌ Connection error:", error);
      retries += 1;
      // socket.active is false when the server refused us (e.g. too many connections): no auto-retry then
      const errorMessage = socket.active
        ? `Can't reach the game server (${error.message || "unknown error"}). Retrying… attempt ${retries}`
        : `Connection refused: ${error.message || "unknown error"}`;
      setError(errorMessage);
      if (retries === 1 || !socket.active) showError(errorMessage);
    });

    socket.on(
      "game:joined",
      (data: {
        sessionId: string;
        playerId: string;
        history: HistoryEntry[];
        characters?: Record<string, Character>;
        character?: Character | null;
        classes?: Record<string, ClassDef>;
        shop?: ShopItem[];
        quest?: Quest | null;
        scene?: Scene;
        suggestions?: string[];
        round?: RoundInfo;
      }) => {
        console.log("✅ Joined session:", data.sessionId);
        myPlayerId = data.playerId;
        setLastSession(data.sessionId);
        setError("");
        setCharacters({
          ...(data.characters ?? {}),
          ...(data.character ? { [data.playerId]: data.character } : {}),
        });
        setClasses(data.classes ?? {});
        setShop(data.shop ?? []);
        setQuest(data.quest ?? null);
        setScene(data.scene ?? { enemies: [] });
        setSuggestions(data.suggestions ?? []);
        setStreaming(data.round?.resolving ? "" : null);
        setRound(data.round ?? null);
        setCreating(false);
        // Replace rather than append, so rejoining after a reconnect doesn't duplicate
        setStory(
          (data.history ?? []).map((h) =>
            toEntry(h.playerId, h.action, h.text, h.timestamp, h.name)
          )
        );
        showSuccess("Joined game session successfully");
      }
    );

    socket.on("game:character_created", (data: { character: Character }) => {
      setCharacters((prev) => ({ ...prev, [myPlayerId]: data.character }));
      setCreating(false);
      setCreateError("");
    });

    socket.on(
      "game:update",
      (data: {
        type: string;
        playerId?: string;
        name?: string;
        text?: string;
        command?: string;
        narrative?: string;
        rolls?: Roll[];
        enemyAttacks?: EnemyAttack[];
        characters?: Record<string, Character>;
        levelUps?: LevelUp[];
        quest?: Quest;
        scene?: Scene;
        suggestions?: string[];
        timestamp: number;
        error?: boolean;
      } & Partial<RoundInfo>) => {
        // Your action reached the server (declared in the round, or played): the input may clear
        if ((data.type === "round" && data.actions?.some((a) => a.playerId === myPlayerId)) || (data.type === "command" && data.playerId === myPlayerId)) {
          setAccepted((n) => n + 1);
        }
        if (data.type === "round") {
          setRound({
            actions: data.actions ?? [],
            waitingOn: data.waitingOn ?? [],
            deadline: data.deadline ?? null,
            resolving: !!data.resolving,
          });
          // Narrating begins and ends with the round; the final narrative also clears it
          setStreaming((text) => (data.resolving ? text ?? "" : null));
        } else if (data.type === "narrative_chunk" && typeof data.text === "string") {
          setStreaming(data.text);
        } else if (data.type === "command" && data.command) {
          append(
            toEntry(data.playerId || "", "command", data.command, data.timestamp, data.name)
          );
        } else if (data.type === "quest" && data.quest) {
          setQuest(data.quest); // the quest ended outside a round (the last standing player left)
        } else if (data.type === "party" && data.characters) {
          // A purchase or a potion shows up here as a change to your own character
          const mine = data.characters[myPlayerId];
          if (mine) announceChanges(myCharacterRef.current, mine);
          setCharacters(data.characters);
        } else if (data.type === "system" && data.text) {
          append(toEntry("System", "system", data.text, data.timestamp));
        } else if (data.type === "rolls" && (data.rolls?.length || data.enemyAttacks?.length)) {
          append({ id: nextEntryId++, playerId: "Dice", command: "", narrative: "", timestamp: data.timestamp, rolls: data.rolls, enemyAttacks: data.enemyAttacks, live: true });
        } else if (data.type === "narrative" && data.narrative) {
          append(toEntry("DM", "narrative", data.narrative, data.timestamp));
          setStreaming(null);
          if (data.suggestions) setSuggestions(data.suggestions);
          const mine = data.characters?.[myPlayerId];
          if (mine) announceChanges(myCharacterRef.current, mine);
          const levelUp = data.levelUps?.find((l) => l.playerId === myPlayerId);
          if (levelUp) showSuccess(`You reached level ${levelUp.level}!`);
          if (data.characters) setCharacters(data.characters);
          if (data.quest) setQuest(data.quest);
          if (data.scene) setScene(data.scene);
          setError(""); // a refusal notice is stale once the DM has answered

          if (data.error) {
            showWarning("AI response may be incomplete due to an error");
          }
        }
      }
    );

    socket.on(
      "game:player_joined",
      (data: { playerId: string; name?: string; sessionId: string; timestamp: number }) => {
        const text = data.name ? `${data.name} has rejoined the adventure.` : `A new player has joined the adventure!`;
        append(toEntry("System", "system", text, data.timestamp));
        showInfo("A new player joined the session");
      }
    );

    socket.on(
      "game:player_left",
      (data: { playerId: string; name?: string; sessionId: string; timestamp: number }) => {
        append(toEntry("System", "system", `${data.name ?? "A player"} has left the adventure.`, data.timestamp));
        showInfo("A player left the session");
      }
    );

    socket.on("game:session_deleted", () => {
      showError("This session was deleted");
      onExit();
    });

    socket.on(
      "game:error",
      (data: { message: string; code?: string; timestamp: number }) => {
        console.error("❌ Game error:", data.message);
        // Any failure ends a pending create (a rate limit or server error would leave the form disabled)
        setCreating(false);
        // The character form shows its own errors; a page banner would outlive the fix
        if (data.code && CREATE_ERROR_CODES.includes(data.code)) {
          setCreateError(data.message);
          return;
        }
        setError(data.message);
        showError(data.message);
        if (data.code === "SESSION_NOT_FOUND" || data.code === "SESSION_FULL") onExit();
      }
    );

    // Cleanup function: drop listeners first so leaving doesn't toast "Connection lost"
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [showError, showSuccess, showInfo, showWarning, onExit]);

  // Join the session (creating it first for "new"); runs again after every reconnect
  useEffect(() => {
    if (!isConnected) return;

    if (sessionId) {
      window.history.replaceState({}, "", `?session=${sessionId}`);
      socket.emit("game:join", { sessionId, playerKey: getPlayerKey() });
      return;
    }

    let cancelled = false;
    fetch(`${API_URL}/api/game`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(campaign ? { campaign } : {}),
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) {
          throw new Error(data.message || `Server error: ${response.status}`);
        }
        // Save even if this effect was cancelled: the session exists on the server either way
        setOwnerToken(data.sessionId, data.ownerToken);
        if (!cancelled) {
          setSessionId(data.sessionId);
          showSuccess("Game session created successfully");
        }
      })
      .catch((error) => {
        if (cancelled) return;
        console.error("❌ Error creating session:", error);
        const errorMessage =
          error instanceof Error
            ? error.message
            : "Failed to create game session";
        setError(errorMessage);
        showError(errorMessage);
      });
    return () => {
      cancelled = true;
    };
  }, [isConnected, sessionId, campaign, showSuccess, showError]);

  const handleCommand = useCallback(
    (command: string) => {
      if (!isConnected) {
        setError("Not connected to server");
        showError("Not connected to server. Please wait for connection.");
        return;
      }

      if (!command.trim()) {
        showError("Command cannot be empty");
        return;
      }

      setError("");
      showInfo(`Sending command: "${command}"`);
      socket.emit("game:command", { command });
    },
    [isConnected, showError, showInfo]
  );

  const handleCreate = useCallback(
    (name: string, cls: string) => {
      setCreating(true);
      setCreateError("");
      socket.emit("game:create_character", { name, cls });
    },
    []
  );

  const handleBuy = useCallback((itemId: string) => socket.emit("game:buy", { itemId }), []);
  const handleDrink = useCallback(() => socket.emit("game:use_item", { item: POTION }), []);

  const copySessionId = async () => {
    const link = `${window.location.origin}${window.location.pathname}?session=${sessionId}`;
    try {
      // navigator.clipboard only exists on https and localhost, and the browser may refuse
      await navigator.clipboard.writeText(link);
    } catch {
      showError(`Couldn't copy the link. Share it by hand: ${link}`);
      return;
    }
    setCopied(true);
    showSuccess("Invite link copied to clipboard!");
    setTimeout(() => setCopied(false), 2000);
  };

  const clearStory = () => {
    setStory([]);
    showSuccess("Story log cleared successfully");
  };

  const myCharacter: Character | undefined = characters[myPlayerId];
  useEffect(() => {
    myCharacterRef.current = myCharacter;
  }, [myCharacter]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-background to-muted/20">
      {/* Header */}
      <FadeInContainer delay={0}>
        <div className="container mx-auto px-4 py-6">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="flex items-center space-x-4">
              <Button variant="ghost" size="sm" onClick={onExit}>
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back to Menu
              </Button>
              <div className="flex items-center space-x-2">
                <Sparkles className="h-6 w-6 text-primary" />
                <h1 className="hidden sm:block text-xl font-bold">AI Dungeon Master</h1>
              </div>
            </div>
            <div className="flex items-center space-x-4">
              <ThemeToggle />
              <Badge variant={isConnected ? "default" : "destructive"}>
                {isConnected ? (
                  <Wifi className="h-3 w-3 mr-1" />
                ) : (
                  <WifiOff className="h-3 w-3 mr-1" />
                )}
                {isConnected ? "Connected" : "Disconnected"}
              </Badge>
            </div>
          </div>
        </div>
      </FadeInContainer>

      <div className="container mx-auto px-4 pb-8">
        {/* Session Info */}
        {sessionId && (
          <FadeInContainer delay={100}>
            <Card className="mb-6 border-primary/20 shadow-lg">
              <CardHeader className="pb-4">
                <CardTitle className="flex items-center justify-between">
                  <span className="flex items-center space-x-2">
                    <BookOpen className="h-5 w-5 text-primary" />
                    <span>Game Session</span>
                  </span>
                  <div className="flex items-center space-x-2">
                    <code className="px-2 py-1 bg-muted rounded text-sm font-mono border border-border">
                      {sessionId}
                    </code>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={copySessionId}
                      aria-label="Copy invite link"
                    >
                      {copied ? (
                        <CheckCircle className="h-4 w-4 text-green-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  Copy the invite link and share it with friends to play together
                </p>
              </CardContent>
            </Card>
          </FadeInContainer>
        )}

        {/* Error Display */}
        {error && (
          <Card className="mb-6 border-destructive">
            <CardContent className="pt-6">
              <div className="flex items-center space-x-2 text-destructive">
                <AlertCircle className="h-4 w-4" />
                <span>{error}</span>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Game Interface */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Story Log */}
          <div className="lg:col-span-2">
            <FadeInContainer delay={200}>
              <Card className="h-[600px] flex flex-col shadow-lg border-primary/10">
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    <span className="flex items-center space-x-2">
                      <BookOpen className="h-5 w-5 text-primary" />
                      <span>Adventure Log</span>
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={clearStory}
                      disabled={story.length === 0}
                    >
                      <Trash2 className="h-4 w-4 mr-2" />
                      Clear
                    </Button>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex-1 overflow-y-auto">
                  <StoryLog story={story} streaming={streaming} />
                </CardContent>
              </Card>
            </FadeInContainer>
          </div>

          {/* Command Panel */}
          <div className="space-y-6">
            {quest && (
              <FadeInContainer delay={250}>
                <QuestPanel quest={quest} scene={scene} />
              </FadeInContainer>
            )}

            <FadeInContainer delay={300}>
              <ActionPanel
                quest={quest}
                myCharacter={myCharacter}
                myPlayerId={myPlayerId}
                classes={classes}
                round={round}
                suggestions={suggestions}
                creating={creating}
                createError={createError}
                onCommand={handleCommand}
                onCreate={handleCreate}
                onExit={onExit}
                accepted={accepted}
              />
            </FadeInContainer>

            {myCharacter && shop.length > 0 && (
              <FadeInContainer delay={325}>
                <ShopPanel shop={shop} character={myCharacter} quest={quest} scene={scene} resolving={!!round?.resolving} onBuy={handleBuy} />
              </FadeInContainer>
            )}

            {Object.keys(characters).length > 0 && (
              <FadeInContainer delay={350}>
                <PartyPanel characters={characters} classes={classes} myPlayerId={myPlayerId} questActive={quest?.status !== "lost" && quest?.status !== "won"} resolving={!!round?.resolving} onDrink={handleDrink} />
              </FadeInContainer>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default GameView;
