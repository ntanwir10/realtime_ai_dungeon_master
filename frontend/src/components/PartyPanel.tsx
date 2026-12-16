import { Coins, FlaskConical, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { POTION, xpForLevel, type Character, type ClassDef } from "../types/game";
import HpBar from "./HpBar";

interface PartyPanelProps {
  characters: Record<string, Character>;
  classes: Record<string, ClassDef>;
  myPlayerId: string;
  questActive: boolean;
  resolving: boolean;
  onDrink: () => void;
}

// Progress to the next level, as a meter like the HP bar
function XpBar({ xp, next, label }: { xp: number; next: number; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={next} aria-valuenow={Math.min(xp, next)} aria-valuetext={`${xp} of ${next}`} className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${Math.min(1, xp / next) * 100}%` }} />
      </div>
      <span className="w-16 shrink-0 text-right text-xs tabular-nums" aria-hidden="true">
        XP {xp}/{next}
      </span>
    </div>
  );
}

// Why the potion can't be drunk right now, or null
const potionBlocked = (c: Character, questActive: boolean, resolving: boolean): string | null =>
  !questActive
    ? "The adventure is over."
    : c.hp <= 0
    ? "You're unconscious."
    : !c.inventory.some((i) => i.toLowerCase() === POTION.toLowerCase())
    ? "You have no Healing Potion."
    : c.hp >= c.maxHp
    ? "You're at full HP."
    : resolving
    ? "Wait until the DM finishes this round."
    : null;

// Each player's character: shared world state, so everyone sees everyone's HP and items
function PartyPanel({ characters, classes, myPlayerId, questActive, resolving, onDrink }: PartyPanelProps) {
  return (
    <Card className="shadow-lg border-primary/10">
      <CardHeader>
        <CardTitle>Party</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-4 text-sm">
          {Object.entries(characters).map(([id, c]) => (
            <li key={id} className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-medium">
                  {c.name}
                  {id === myPlayerId && <span className="text-muted-foreground"> (you)</span>}
                </span>
                {c.hp <= 0 && <Badge variant="destructive">Down</Badge>}
              </div>
              <p className="text-muted-foreground">
                {classes[c.cls]?.label ?? c.cls} · Level {c.level}
              </p>
              <HpBar hp={c.hp} maxHp={c.maxHp} label={`${c.name} HP`} />
              <XpBar xp={c.xp} next={xpForLevel(c.level + 1)} label={`${c.name} XP`} />
              {id === myPlayerId && (() => {
                const blocked = potionBlocked(c, questActive, resolving);
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="outline" disabled={!!blocked} onClick={onDrink} aria-describedby={blocked ? "potion-reason" : undefined}>
                      <FlaskConical className="mr-1 h-3 w-3" aria-hidden="true" />
                      Drink Healing Potion (+10 HP)
                    </Button>
                    {blocked && (
                      <span id="potion-reason" className="text-xs text-muted-foreground">
                        {blocked}
                      </span>
                    )}
                  </div>
                );
              })()}
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
                <span className="flex items-center">
                  <Coins className="mr-1 h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="sr-only">Gold: </span>
                  {c.gold}
                </span>
                <span className="flex min-w-0 items-center">
                  <MapPin className="mr-1 h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="sr-only">Location: </span>
                  <span className="break-words">{c.location}</span>
                </span>
              </p>
              <ul className="flex flex-wrap gap-1" aria-label={`${c.name}'s items`}>
                {c.inventory.length ? (
                  c.inventory.map((item, i) => (
                    <li key={i}>
                      <Badge variant="outline" className="max-w-full">
                        {item}
                      </Badge>
                    </li>
                  ))
                ) : (
                  <li className="text-muted-foreground">Empty-handed</li>
                )}
              </ul>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export default PartyPanel;
