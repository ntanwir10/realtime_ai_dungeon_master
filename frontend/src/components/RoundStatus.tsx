import { useEffect, useState } from "react";
import type { RoundInfo } from "../types/game";
import { LoadingSpinner } from "./LoadingSpinner";

// Shows the declared actions of the open round, who it waits on, and the DM narrating
function RoundStatus({ round, myPlayerId }: { round: RoundInfo | null; myPlayerId: string }) {
  const [now, setNow] = useState(() => Date.now());
  const deadline = round && !round.resolving ? round.deadline : null;

  // One interval while a countdown is shown
  useEffect(() => {
    if (!deadline) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [deadline]);

  if (!round || (!round.actions.length && !round.waitingOn.length && !round.resolving)) return null;
  const seconds = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : null;

  // Polite live region: the ticking number is hidden from it, so only state changes are announced
  return (
    <div role="status" aria-live="polite" className="mb-4 space-y-1 text-sm text-muted-foreground">
      {round.actions.map((a) => (
        <p key={a.playerId}>
          {a.name}: {a.text}
          {a.playerId === myPlayerId && !round.resolving && " (you can change it until the round starts)"}
        </p>
      ))}
      {round.resolving ? (
        <LoadingSpinner size="sm" text="The DM is narrating…" />
      ) : (
        round.waitingOn.length > 0 && (
          <p>
            Waiting for {round.waitingOn.map((w) => w.name).join(", ")}
            {seconds !== null && <span aria-hidden="true"> · {seconds}s</span>}
          </p>
        )
      )}
    </div>
  );
}

export default RoundStatus;
