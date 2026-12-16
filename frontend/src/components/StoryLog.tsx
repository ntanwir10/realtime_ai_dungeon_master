import { useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { EnemyAttack, LogEntry, Roll } from "../types/game";
import { LoadingSpinner } from "./LoadingSpinner";

interface StoryLogProps {
  story: LogEntry[];
  streaming: string | null; // the DM's text so far; "" before the first chunk, null when not narrating
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

// A live roll's d20 cycles for ~600 ms, then settles on the real value
function useRollingNumber(final: number, live: boolean) {
  const [shown, setShown] = useState(final);
  useEffect(() => {
    if (!live || window.matchMedia(REDUCED_MOTION).matches) return;
    const cycle = setInterval(() => setShown(1 + Math.floor(Math.random() * 20)), 60);
    const stop = setTimeout(() => {
      clearInterval(cycle);
      setShown(final);
    }, 600);
    return () => {
      clearInterval(cycle);
      clearTimeout(stop);
    };
  }, [final, live]);
  return shown;
}

function RollChip({ r, live }: { r: Roll; live: boolean }) {
  const shown = useRollingNumber(r.d20, live);
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-muted/40 px-3 py-1.5 text-xs">
      <span aria-hidden="true">{r.target ? "⚔️" : "🎲"}</span>
      <span>
        <span className="font-medium">{r.name}</span>
        {r.target ? ` attacks ${r.target.name}` : ` · ${r.stat.toUpperCase()} check`}
        {r.reason ? ` (${r.reason})` : ""}:{" "}
        {/* The cycling digits are hidden from screen readers, which get the real value */}
        <span aria-hidden="true" className="inline-block min-w-[1.25rem] text-center font-mono font-semibold tabular-nums">
          {shown}
        </span>
        <span className="sr-only">{r.d20}</span> {r.bonus >= 0 ? "+" : "−"} {Math.abs(r.bonus)} = {r.total} vs DC {r.dc} ·
      </span>
      <Badge variant={r.success ? "secondary" : "destructive"}>
        {r.target
          ? r.hit
            ? `${r.crit ? "Critical hit" : "Hit"} for ${r.damage}${r.defeated ? ` · ${r.target.name} defeated` : ""}`
            : r.d20 === 1 ? "Miss (natural 1)" : "Miss"
          : r.success ? "Success" : "Failure"}
      </Badge>
    </p>
  );
}

function EnemyAttackChip({ a, live }: { a: EnemyAttack; live: boolean }) {
  const shown = useRollingNumber(a.d20, live);
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border bg-muted/40 px-3 py-1.5 text-xs">
      <span aria-hidden="true">🗡️</span>
      <span>
        <span className="font-medium">{a.enemyName}</span> attacks {a.targetName}:{" "}
        <span aria-hidden="true" className="inline-block min-w-[1.25rem] text-center font-mono font-semibold tabular-nums">
          {shown}
        </span>
        <span className="sr-only">{a.d20}</span> + {a.bonus} = {a.total} vs {a.defense} ·
      </span>
      <Badge variant={a.hit ? "destructive" : "secondary"}>
        {a.hit ? `${a.crit ? "Critical hit" : "Hit"} for ${a.damage}` : a.d20 === 1 ? "Miss (natural 1)" : "Miss"}
      </Badge>
      {a.downed && <Badge variant="destructive">{a.targetName} is down</Badge>}
    </p>
  );
}

function StoryLog({ story, streaming }: StoryLogProps) {
  const endRef = useRef<HTMLDivElement>(null);
  // Keep the newest entry in view; "nearest" scrolls the log, not the page, when it can
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [story.length, streaming]);

  if (story.length === 0 && streaming === null) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        <div className="text-center">
          <p className="text-lg font-medium mb-2">Welcome to your adventure!</p>
          <p className="text-sm">
            Start by describing your first action below.
          </p>
        </div>
      </div>
    );
  }

  return (
    <ScrollArea className="h-full">
      {/* #root centers text (App.css); long narration reads better left-aligned */}
      <div className="space-y-3 pr-4 text-left">
        {/* Only finished entries are announced; the streaming card below is outside the live region */}
        <div className="space-y-3" aria-live="polite">
          {story.map((update) =>
            update.rolls || update.enemyAttacks ? (
              <div key={update.id} className="space-y-1">
                {update.rolls?.map((r, i) => (
                  <RollChip key={i} r={r} live={!!update.live} />
                ))}
                {update.enemyAttacks?.map((a, i) => (
                  <EnemyAttackChip key={`e${i}`} a={a} live={!!update.live} />
                ))}
              </div>
            ) : update.playerId === "System" ? (
              <p key={update.id} className="text-center text-xs text-muted-foreground">
                {update.narrative}
              </p>
            ) : update.playerId === "DM" ? (
              <Card key={update.id} className="border-l-4 border-l-primary py-0">
                <CardContent className="p-4">
                  <Badge variant="secondary" className="mb-2 text-xs">
                    DM
                  </Badge>
                  <p className="text-sm leading-relaxed whitespace-pre-line">{update.narrative}</p>
                </CardContent>
              </Card>
            ) : (
              <p key={update.id} className="text-sm break-words">
                <span className="font-semibold">{update.playerId}</span>{" "}
                <span className="text-muted-foreground">{update.narrative}</span>
              </p>
            )
          )}
        </div>
        {streaming !== null && (
          <Card className="border-l-4 border-l-primary py-0" aria-hidden="true">
            <CardContent className="p-4">
              <Badge variant="secondary" className="mb-2 text-xs">
                DM
              </Badge>
              {streaming ? (
                <p className="text-sm leading-relaxed whitespace-pre-line">{streaming}</p>
              ) : (
                <LoadingSpinner size="sm" text="The DM is narrating…" className="justify-start" />
              )}
            </CardContent>
          </Card>
        )}
        <div ref={endRef} />
      </div>
    </ScrollArea>
  );
}

export default StoryLog;
