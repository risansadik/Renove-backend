import { Redis } from "ioredis";

let redisClient: Redis | null = null;
let hasLoggedError = false;

export const initRedis = (): Redis => {
  if (!redisClient) {
    const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";

    redisClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      connectTimeout: 3000,
      lazyConnect: false,
      retryStrategy(times) {
        if (times > 3) {
          if (!hasLoggedError) {
            console.warn("[Redis] Maximum reconnection attempts reached. Redis is unavailable; falling back to memory cache.");
            hasLoggedError = true;
          }
          return null; // Stop retrying forever
        }
        return Math.min(times * 500, 2000);
      },
    });

    redisClient.on("connect", () => {
      console.log("Redis connected successfully");
      hasLoggedError = false;
    });

    redisClient.on("error", (err) => {
      if (!hasLoggedError) {
        console.warn(`[Redis] Connection warning (${err.message}). Using fallback memory cache.`);
        hasLoggedError = true;
      }
    });
  }

  return redisClient;
};

export const isRedisAvailable = (): boolean => {
  return redisClient !== null && redisClient.status === "ready";
};

export { redisClient };
