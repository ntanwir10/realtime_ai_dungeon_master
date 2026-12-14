import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Owner tokens for sessions this browser created; the server requires one to delete a session
const OWNER_TOKENS_KEY = "ai-dungeon-owner-tokens";

export function getOwnerTokens(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(OWNER_TOKENS_KEY) || "{}");
  } catch {
    return {};
  }
}

export function setOwnerToken(sessionId: string, token: string | null) {
  const tokens = getOwnerTokens();
  if (token) tokens[sessionId] = token;
  else delete tokens[sessionId];
  localStorage.setItem(OWNER_TOKENS_KEY, JSON.stringify(tokens));
}
