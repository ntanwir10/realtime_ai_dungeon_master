import rateLimit from "express-rate-limit";
import { Request, Response } from "express";
import { getClient } from "../redisClient.js";

// Enhanced rate limiter with different configurations
export const createRateLimiter = (
  windowMs: number,
  max: number,
  message?: string,
  skipSuccessfulRequests = false
) => {
  return rateLimit({
    windowMs,
    max,
    skipSuccessfulRequests,
    message: {
      error:
        message || "Too many requests from this IP, please try again later.",
      retryAfter: Math.ceil(windowMs / 1000),
    },
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        message:
          message || "Too many requests from this IP, please try again later.",
        retryAfter: Math.ceil(windowMs / 1000),
        timestamp: new Date().toISOString(),
      });
    },
    // Default key is the client IP (IPv6-aware). Adding the User-Agent let clients
    // bypass limits by changing it.
  });
};

// Different rate limiters for different endpoints
export const generalLimiter = createRateLimiter(
  15 * 60 * 1000, // 15 minutes
  100, // 100 requests per window
  "Too many requests from this IP, please try again later."
);

export const sessionCreationLimiter = createRateLimiter(
  5 * 60 * 1000, // 5 minutes
  5, // 5 session creations per 5 minutes
  "Too many session creation attempts. Please wait before creating another session."
);

export const loreLimiter = createRateLimiter(
  10 * 60 * 1000, // 10 minutes
  20, // 20 lore operations per 10 minutes
  "Too many lore operations. Please wait before making more changes."
);

// Every game command costs an OpenAI call, so commands share one budget per client IP
// across all of that client's sockets (in Redis, so it also holds across restarts).
export const COMMANDS_PER_MINUTE = 20;

export async function allowCommand(ip: string): Promise<boolean> {
  const key = `ratelimit:commands:${ip}`;
  const [, count] = await getClient()
    .multi()
    // Start the 60s window only if none is running, then count this command
    .set(key, 0, { condition: "NX", expiration: { type: "EX", value: 60 } })
    .incr(key)
    .exec();
  return Number(count) <= COMMANDS_PER_MINUTE;
}
