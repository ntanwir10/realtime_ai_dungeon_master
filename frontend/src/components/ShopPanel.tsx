import { ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Character, Quest, Scene, ShopItem } from "../types/game";

interface ShopPanelProps {
  shop: ShopItem[];
  character: Character;
  quest: Quest | null;
  scene: Scene;
  resolving: boolean;
  onBuy: (itemId: string) => void;
}

// Why buying is off right now, or null when the shop is open
const shopClosedReason = (character: Character, quest: Quest | null, scene: Scene, resolving: boolean): string | null =>
  quest && quest.status !== "active"
    ? "The adventure is over."
    : scene.enemies.length > 0
    ? "The shop is closed during a fight."
    : character.hp <= 0
    ? "You're unconscious."
    : resolving
    ? "Wait until the DM finishes this round."
    : null;

function ShopPanel({ shop, character, quest, scene, resolving, onBuy }: ShopPanelProps) {
  const closed = shopClosedReason(character, quest, scene, resolving);
  return (
    <Card className="shadow-lg border-primary/10">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          <span className="flex items-center space-x-2">
            <ShoppingBag className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <span>Shop</span>
          </span>
          <span className="text-sm font-normal text-muted-foreground">{character.gold} gold</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {closed && <p className="text-muted-foreground">{closed}</p>}
        <ul className="space-y-2">
          {shop.map((item) => {
            const short = item.price - character.gold;
            return (
              <li key={item.id} className="flex items-center justify-between gap-2">
                <span>
                  {item.name} <span className="text-muted-foreground">{item.price} g</span>
                  {!closed && short > 0 && <span className="block text-xs text-muted-foreground">Need {short} more gold</span>}
                </span>
                <Button type="button" size="sm" variant="outline" disabled={!!closed || short > 0} onClick={() => onBuy(item.id)} aria-label={`Buy ${item.name} for ${item.price} gold`}>
                  Buy
                </Button>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

export default ShopPanel;
