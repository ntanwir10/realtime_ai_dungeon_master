import { useEffect, useState, useCallback } from "react";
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
  Heart,
  MapPin,
  Package,
} from "lucide-react";
import StoryLog from "./StoryLog";
import CommandInput from "./CommandInput";
import { useToast } from "./useToast";
import { LoadingSpinner } from "./LoadingSpinner";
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

interface GameUpdate {
  playerId: string;
  command: string;
  narrative: string;
  timestamp?: number;
}

interface HistoryEntry {
  playerId: string;
  action: string;
  text: string;
  timestamp: number;
}

// Turns a logged or broadcast action into a story-log entry
const toEntry = (
  playerId: string,
  action: string,
  text: string,
  timestamp?: number
): GameUpdate =>
  action === "narrative"
    ? { playerId: "DM", command: "", narrative: text, timestamp }
    : {
        playerId:
          playerId === myPlayerId ? "You" : `Player ${playerId.slice(0, 4)}`,
        command: "action",
        narrative: text,
        timestamp,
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

interface Character {
  location: string;
  hp: number;
  inventory: string[];
}

interface GameViewProps {
  sessionId: string; // an existing session id, or "new" to create one
  onExit: () => void;
}

function GameView({ sessionId: requestedSession, onExit }: GameViewProps) {
  const [story, setStory] = useState<GameUpdate[]>([]);
  const [sessionId, setSessionId] = useState(
    requestedSession === "new" ? "" : requestedSession
  );
  const [isConnected, setIsConnected] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [characters, setCharacters] = useState<Record<string, Character>>({});
  const { showError, showSuccess, showInfo, showWarning } = useToast();

  // Create the socket once; socket.io itself retries up to 5 times
  useEffect(() => {
    socket = createSocket();
    let retries = 0;
    // Keep only the last 50 entries to prevent memory issues
    const append = (entry: GameUpdate) =>
      setStory((prevStory) => [...prevStory, entry].slice(-50));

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
      // A reply sent while we're disconnected never reaches us, so don't wait for it
      setIsLoading(false);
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
      }) => {
        console.log("✅ Joined session:", data.sessionId);
        myPlayerId = data.playerId;
        setLastSession(data.sessionId);
        setError("");
        setCharacters(data.characters ?? {});
        // Replace rather than append, so rejoining after a reconnect doesn't duplicate
        setStory(
          (data.history ?? []).map((h) =>
            toEntry(h.playerId, h.action, h.text, h.timestamp)
          )
        );
        showSuccess("Joined game session successfully");
      }
    );

    socket.on(
      "game:update",
      (data: {
        type: string;
        playerId?: string;
        command?: string;
        narrative?: string;
        characters?: Record<string, Character>;
        timestamp: number;
        error?: boolean;
      }) => {
        // The server runs one AI call per session at a time, so anyone's command
        // makes everyone wait, and any DM reply ends the wait
        if (data.type === "command" && data.command) {
          append(
            toEntry(data.playerId || "", "command", data.command, data.timestamp)
          );
          setIsLoading(true);
        } else if (data.type === "narrative" && data.narrative) {
          append(toEntry("DM", "narrative", data.narrative, data.timestamp));
          if (data.characters) setCharacters(data.characters);
          setIsLoading(false);
          setError(""); // e.g. a "DM is busy" notice is stale once the DM has answered

          if (data.error) {
            showWarning("AI response may be incomplete due to an error");
          }
        }
      }
    );

    socket.on(
      "game:player_joined",
      (data: { playerId: string; sessionId: string; timestamp: number }) => {
        append({
          playerId: "System",
          command: "Player Joined",
          narrative: `A new player has joined the adventure!`,
          timestamp: data.timestamp,
        });
        showInfo("A new player joined the session");
      }
    );

    socket.on(
      "game:player_left",
      (data: { playerId: string; sessionId: string; timestamp: number }) => {
        append({
          playerId: "System",
          command: "Player Left",
          narrative: `A player has left the adventure.`,
          timestamp: data.timestamp,
        });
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
        setError(data.message);
        setIsLoading(false);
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
  }, [isConnected, sessionId, showSuccess, showError]);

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

      setIsLoading(true);
      setError("");
      showInfo(`Sending command: "${command}"`);
      socket.emit("game:command", { command });
    },
    [isConnected, showError, showInfo]
  );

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
                  <StoryLog story={story} />
                </CardContent>
              </Card>
            </FadeInContainer>
          </div>

          {/* Command Panel */}
          <div className="space-y-6">
            <FadeInContainer delay={300}>
              <Card className="shadow-lg border-primary/10">
                <CardHeader>
                  <CardTitle className="flex items-center space-x-2">
                    <Sparkles className="h-5 w-5 text-primary" />
                    <span>Your Actions</span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <CommandInput
                    onCommand={handleCommand}
                    disabled={isLoading}
                  />
                  {isLoading && (
                    <div className="flex items-center justify-center mt-4 text-muted-foreground">
                      <LoadingSpinner size="sm" text="AI is thinking..." />
                    </div>
                  )}
                </CardContent>
              </Card>
            </FadeInContainer>

            {/* Party: each player's character (shared world state) */}
            {Object.keys(characters).length > 0 && (
              <FadeInContainer delay={350}>
                <Card className="shadow-lg border-primary/10">
                  <CardHeader>
                    <CardTitle>Party</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-4 text-sm">
                    {Object.entries(characters).map(([id, character]) => (
                      <div key={id} className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-medium">
                            {id === myPlayerId ? "You" : `Player ${id.slice(0, 4)}`}
                          </span>
                          <Badge
                            variant={character.hp > 30 ? "secondary" : "destructive"}
                          >
                            <Heart className="h-3 w-3 mr-1" />
                            {character.hp}/100
                          </Badge>
                        </div>
                        <p className="flex items-center text-muted-foreground">
                          <MapPin className="h-3 w-3 mr-1 shrink-0" />
                          {character.location}
                        </p>
                        <p className="flex items-center text-muted-foreground">
                          <Package className="h-3 w-3 mr-1 shrink-0" />
                          {character.inventory.length
                            ? character.inventory.join(", ")
                            : "Empty-handed"}
                        </p>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              </FadeInContainer>
            )}

            {/* Quick Commands */}
            <FadeInContainer delay={400}>
              <Card className="shadow-lg border-primary/10">
                <CardHeader>
                  <CardTitle>Quick Commands</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-start hover:bg-primary/5 transition-colors"
                    onClick={() => handleCommand("look around")}
                    disabled={isLoading}
                  >
                    Look around
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-start hover:bg-primary/5 transition-colors"
                    onClick={() => handleCommand("check inventory")}
                    disabled={isLoading}
                  >
                    Check inventory
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full justify-start hover:bg-primary/5 transition-colors"
                    onClick={() => handleCommand("help")}
                    disabled={isLoading}
                  >
                    Help
                  </Button>
                </CardContent>
              </Card>
            </FadeInContainer>

            {/* Game Tips */}
            <FadeInContainer delay={500}>
              <Card className="shadow-lg border-primary/10">
                <CardHeader>
                  <CardTitle>Tips</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm text-muted-foreground">
                  <p>• Be descriptive with your actions</p>
                  <p>• Use "talk to [character]" for dialogue</p>
                  <p>• Try "examine [object]" for details</p>
                  <p>• Use "go [direction]" to move</p>
                </CardContent>
              </Card>
            </FadeInContainer>
          </div>
        </div>
      </div>
    </div>
  );
}

export default GameView;
