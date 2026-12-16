import { ScrollText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Quest, Scene } from "../types/game";
import HpBar from "./HpBar";

function QuestPanel({ quest, scene }: { quest: Quest; scene: Scene }) {
  return (
    <Card className="shadow-lg border-primary/10">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          <span className="flex items-center space-x-2">
            <ScrollText className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <span>{quest.title}</span>
          </span>
          <Badge variant={quest.status === "lost" ? "destructive" : quest.status === "won" ? "default" : "secondary"}>
            {quest.status === "won" ? "Won" : quest.status === "lost" ? "Lost" : "Active"}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-sm">
        <p>{quest.goal}</p>
        <p className="text-muted-foreground">Round {quest.rounds}</p>
        {quest.summary && (
          <details className="pt-1">
            <summary className="cursor-pointer font-medium">Story so far</summary>
            <p className="pt-1 text-muted-foreground">{quest.summary}</p>
          </details>
        )}
        {scene.enemies.length > 0 && (
          <div className="pt-2">
            <p className="font-medium">Enemies</p>
            <ul className="space-y-2 pt-1">
              {scene.enemies.map((e) => (
                <li key={e.id} className="space-y-1">
                  <span>{e.name}</span>
                  <HpBar hp={e.hp} maxHp={e.maxHp} label={`${e.name} HP`} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default QuestPanel;
