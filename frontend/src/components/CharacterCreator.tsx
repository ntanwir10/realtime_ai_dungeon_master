import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { AlertCircle, Heart, Package } from "lucide-react";
import { STATS, formatStat, type ClassDef } from "../types/game";

interface CharacterCreatorProps {
  classes: Record<string, ClassDef>;
  onCreate: (name: string, cls: string) => void;
  pending: boolean;
  error: string;
}

function CharacterCreator({ classes, onCreate, pending, error }: CharacterCreatorProps) {
  const [name, setName] = useState("");
  const [cls, setCls] = useState("");
  const ids = Object.keys(classes);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim() && cls && !pending) onCreate(name, cls);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-2">
        <label htmlFor="character-name" className="text-sm font-medium">
          Character name
        </label>
        <Input
          id="character-name"
          value={name}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
          maxLength={24}
          placeholder="e.g. Aria"
          autoComplete="off"
          disabled={pending}
        />
      </div>

      <fieldset className="space-y-2" disabled={pending}>
        <legend className="text-sm font-medium mb-2">Class</legend>
        {ids.map((id) => {
          const c = classes[id];
          return (
            <label
              key={id}
              className="block cursor-pointer rounded-md border p-3 text-sm transition-colors hover:bg-primary/5 has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50"
            >
              <input
                type="radio"
                name="character-class"
                value={id}
                checked={cls === id}
                onChange={() => setCls(id)}
                className="sr-only"
              />
              <span className="flex items-center justify-between">
                <span className="font-medium">{c.label}</span>
                <Badge variant="secondary">
                  <Heart className="h-3 w-3 mr-1" />
                  {c.maxHp} HP
                </Badge>
              </span>
              <span className="mt-1 block text-muted-foreground">
                {STATS.map((s) => formatStat(s, c.stats[s])).join(", ")}
              </span>
              <span className="mt-1 flex items-center text-muted-foreground">
                <Package className="h-3 w-3 mr-1 shrink-0" />
                {c.kit.join(", ")}
              </span>
            </label>
          );
        })}
      </fieldset>

      {error && (
        <div role="alert" className="flex items-center space-x-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Button type="submit" className="w-full" disabled={pending || !name.trim() || !cls}>
        {pending ? "Creating..." : "Begin adventure"}
      </Button>
    </form>
  );
}

export default CharacterCreator;
