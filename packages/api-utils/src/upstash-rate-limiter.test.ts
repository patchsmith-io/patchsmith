import type { Ratelimit } from "@upstash/ratelimit";
import { expect, it } from "vite-plus/test";

import { createUpstashRateLimiter } from "#upstash-rate-limiter";

it("forwards weighted requests and drains pending sliding-window work", async () => {
  const pending = Promise.withResolvers<undefined>();
  const calls: { key: string; rate: number | undefined }[] = [];

  const response = Promise.resolve({
    limit: 3,
    pending: pending.promise,
    remaining: 1,
    reset: 1000,
    success: true,
  });

  const upstream: Pick<Ratelimit, "limit"> = {
    limit: async (key, options) => {
      calls.push({ key, rate: options?.rate });

      return await response;
    },
  };

  const limiter = createUpstashRateLimiter(upstream);
  let complete = false;

  const result = (async () => {
    const limited = await limiter.limit("user:1", { weight: 2 });
    complete = true;

    return limited;
  })();

  await Promise.resolve();
  expect(calls).toEqual([{ key: "user:1", rate: 2 }]);
  expect(complete).toBe(false);
  pending.resolve(undefined);
  await expect(result).resolves.toEqual({
    limit: 3,
    remaining: 1,
    reset: 1000,
    success: true,
  });
});

it("schedules pending work without blocking the serverless response", async () => {
  const pending = Promise.withResolvers<undefined>();

  const response = Promise.resolve({
    limit: 3,
    pending: pending.promise,
    remaining: 0,
    reset: 1000,
    success: false,
  });

  const upstream: Pick<Ratelimit, "limit"> = {
    limit: async () => await response,
  };

  let scheduled: Promise<unknown> | undefined;

  const limiter = createUpstashRateLimiter(upstream, (task) => {
    scheduled = task;
  });

  await expect(limiter.limit("user:1")).resolves.toMatchObject({
    success: false,
  });
  expect(scheduled).toBe(pending.promise);
  pending.resolve(undefined);
});
