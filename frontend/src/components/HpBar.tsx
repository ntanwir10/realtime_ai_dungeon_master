import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

// Colour follows the share of HP left, but the "18/30" label always says it too
const fillColor = (ratio: number) => (ratio > 0.6 ? "bg-emerald-500" : ratio > 0.3 ? "bg-amber-500" : "bg-destructive");

function HpBar({ hp, maxHp, label }: { hp: number; maxHp: number; label: string }) {
  const ratio = maxHp > 0 ? Math.min(1, Math.max(0, hp / maxHp)) : 0;
  const [flash, setFlash] = useState(false);
  const last = useRef(hp);

  // Pulses briefly when HP changes; motion-safe keeps it still for reduced-motion users
  useEffect(() => {
    if (last.current === hp) return;
    last.current = hp;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 800);
    return () => clearTimeout(t);
  }, [hp]);

  return (
    <div className="flex items-center gap-2">
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={maxHp}
        aria-valuenow={hp}
        aria-valuetext={`${hp} of ${maxHp}`}
        className={cn("h-2 flex-1 overflow-hidden rounded-full bg-muted", flash && "motion-safe:animate-pulse ring-2 ring-primary/40")}
      >
        <div className={cn("h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", fillColor(ratio))} style={{ width: `${ratio * 100}%` }} />
      </div>
      <span className="w-12 shrink-0 text-right text-xs tabular-nums" aria-hidden="true">
        {hp}/{maxHp}
      </span>
    </div>
  );
}

export default HpBar;
