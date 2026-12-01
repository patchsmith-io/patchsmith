import { ratelimit } from "@orpc/ratelimit";
import type { RateLimiter } from "@orpc/ratelimit";
import { BaseRedisRateLimiter } from "@orpc/ratelimit/base-redis";
import { MemoryRateLimiter } from "@orpc/ratelimit/memory";
import { UpstashRateLimiter } from "@orpc/ratelimit/upstash";
import type { Context, MiddlewareOptions } from "@orpc/server";
import { getKV } from "@patchsmith/kv";
import type { KV } from "@patchsmith/kv";

export { RateLimitHandlerPlugin } from "@orpc/ratelimit";

type RateLimiterKV =
  | Pick<KV<"upstash">, "engine" | "type">
  | { engine: Pick<KV<"redis">["engine"], "eval">; type: "redis" }
  | null;

export const createRateLimiter = (
  { maxRequests, window }: { maxRequests: number; window: number },
  kv: RateLimiterKV = getKV()
): RateLimiter => {
  const options = { maxRequests, prefix: "patchsmith:ratelimit:", window };

  if (kv?.type === "upstash") {
    return new UpstashRateLimiter(kv.engine, options);
  }

  if (kv?.type === "redis") {
    const redis = kv.engine;

    // Keep the shared ioredis connection through oRPC's Redis adapter base.
    class IORedisRateLimiter extends BaseRedisRateLimiter {
      private readonly redis = redis;
      protected async evalScript(
        script: string,
        keys: string[],
        args: string[]
      ): ReturnType<typeof redis.eval> {
        return await this.redis.eval(script, keys.length, ...keys, ...args);
      }
    }

    return new IORedisRateLimiter(options);
  }

  return new MemoryRateLimiter({ maxRequests, window });
};

export const ratelimitMiddleware = <
  TInContext extends Context,
  TInput = unknown,
>(
  limiter: RateLimiter,
  key: (
    // oxlint-disable-next-line typescript/no-generated-empty-object-type -- This empty mapped type is intentional: its keyof is never, so generic defaults do not introduce arbitrary keys.
    options: MiddlewareOptions<TInContext, unknown, Record<never, never>>,
    input: TInput
  ) => string
) =>
  ratelimit<TInContext, TInput>({
    key,
    limiter,
  });
