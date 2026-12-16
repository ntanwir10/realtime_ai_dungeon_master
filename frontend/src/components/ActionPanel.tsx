import { Skull, Sparkles, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Character, ClassDef, Quest, RoundInfo } from "../types/game";
import CharacterCreator from "./CharacterCreator";
import CommandInput from "./CommandInput";
import RoundStatus from "./RoundStatus";

interface ActionPanelProps {
  quest: Quest | null;
  myCharacter: Character | undefined;
  myPlayerId: string;
  classes: Record<string, ClassDef>;
  round: RoundInfo | null;
  suggestions: string[];
  creating: boolean;
  createError: string;
  onCommand: (command: string) => void;
  onCreate: (name: string, cls: string) => void;
  onExit: () => void;
  accepted?: number; // see CommandInput
}

// What you can do now: the end of the quest, the character form, or your action input
function ActionPanel({ quest, myCharacter, myPlayerId, classes, round, suggestions, creating, createError, onCommand, onCreate, onExit, accepted }: ActionPanelProps) {
  const won = quest?.status === "won";
  if (quest && quest.status !== "active") {
    return (
      <Card className="shadow-lg border-primary/10">
        <CardHeader>
          <CardTitle className="flex items-center space-x-2">
            {won ? <Trophy className="h-5 w-5 text-primary" /> : <Skull className="h-5 w-5 text-destructive" />}
            <span>{won ? "Victory" : "Defeat"}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {won ? "The quest is complete. The tale will be told for years." : "The party has fallen. The quest is lost."}
          </p>
          <Button className="w-full" onClick={onExit}>
            Start a new adventure
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!myCharacter) {
    return (
      <Card className="shadow-lg border-primary/10">
        <CardHeader>
          <CardTitle className="flex items-center space-x-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <span>Create your character</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <CharacterCreator classes={classes} onCreate={onCreate} pending={creating} error={createError} />
        </CardContent>
      </Card>
    );
  }

  const down = myCharacter.hp <= 0;
  return (
    <Card className="shadow-lg border-primary/10">
      <CardHeader>
        <CardTitle className="flex items-center space-x-2">
          <Sparkles className="h-5 w-5 text-primary" />
          <span>Your Actions</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {down ? (
          <p className="text-sm text-muted-foreground">You're unconscious. A teammate can help you back up.</p>
        ) : (
          <>
            <RoundStatus round={round} myPlayerId={myPlayerId} />
            <CommandInput
              onCommand={onCommand}
              accepted={accepted}
              hint={
                round?.resolving
                  ? "Your action joins the next round."
                  : round?.actions.some((a) => a.playerId === myPlayerId)
                  ? "Sending again replaces your action."
                  : undefined
              }
            />
            {suggestions.length > 0 && (
              <div role="group" aria-label="Suggested actions" className="mt-3 flex flex-wrap gap-2">
                {suggestions.map((text) => (
                  // Model text: rendered as plain text and sent like a typed action
                  <Button key={text} type="button" variant="outline" size="sm" className="h-auto max-w-full whitespace-normal py-1.5 text-left" onClick={() => onCommand(text)}>
                    {text}
                  </Button>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default ActionPanel;
