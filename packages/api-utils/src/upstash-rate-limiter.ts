import type { RateLimiter } from "@orpc/ratelimit";
import type { Ratelimit } from "@upstash/ratelimit";

/** Preserve Upstash's sliding window when adapting it to oRPC's limiter interface. */
export const createUpstashRateLimiter = (
  upstash: Pick<Ratelimit, "limit">,
  waitUntil?: (pending: Promise<unknown>) => void
): RateLimiter => ({
  limit: async (key, options) => {
    const { pending, ...result } = await upstash.limit(key, {
      rate: options?.weight,
    });

    if (waitUntil) {
      waitUntil(pending);
    } else {
      await pending;
    }

    return result;
  },
});
