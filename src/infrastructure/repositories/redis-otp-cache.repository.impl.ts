import { injectable, inject } from "inversify";
import { Redis } from "ioredis";
import { TYPES } from "../../shared/constants/tokens";
import type { IOtpCacheRepository } from "../../domain/repositories/otp-cache.repository";

interface CachedOtp {
  otp: string;
  expiresAt: number;
}

@injectable()
export class RedisOtpCacheRepository implements IOtpCacheRepository {
  private static readonly _memoryCache = new Map<string, CachedOtp>();

  constructor(@inject(TYPES.RedisClient) private readonly _redis: Redis) {}

  async setOtp(email: string, otp: string, ttlSeconds: number): Promise<void> {
    const key = `otp:${email.toLowerCase()}`;
    const expiresAt = Date.now() + ttlSeconds * 1000;

    // Always set in memory cache as reliable fallback
    RedisOtpCacheRepository._memoryCache.set(key, { otp, expiresAt });

    // Try Redis if connected
    if (this._redis.status === "ready") {
      try {
        await this._redis.set(key, otp, "EX", ttlSeconds);
      } catch (err) {
        console.warn("[OtpCache] Redis set failed, retained in-memory:", err instanceof Error ? err.message : String(err));
      }
    }
  }

  async getOtp(email: string): Promise<string | null> {
    const key = `otp:${email.toLowerCase()}`;

    // Try Redis first if connected
    if (this._redis.status === "ready") {
      try {
        const val = await this._redis.get(key);
        if (val) return val;
      } catch (err) {
        console.warn("[OtpCache] Redis get failed, checking in-memory:", err instanceof Error ? err.message : String(err));
      }
    }

    // Check in-memory fallback
    const cached = RedisOtpCacheRepository._memoryCache.get(key);
    if (!cached) return null;

    if (Date.now() > cached.expiresAt) {
      RedisOtpCacheRepository._memoryCache.delete(key);
      return null;
    }

    return cached.otp;
  }

  async deleteOtp(email: string): Promise<void> {
    const key = `otp:${email.toLowerCase()}`;
    RedisOtpCacheRepository._memoryCache.delete(key);

    if (this._redis.status === "ready") {
      try {
        await this._redis.del(key);
      } catch (err) {
        console.warn("[OtpCache] Redis del failed:", err instanceof Error ? err.message : String(err));
      }
    }
  }
}
