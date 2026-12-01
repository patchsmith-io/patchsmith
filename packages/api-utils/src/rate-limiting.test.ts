import { os } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ getKV: vi.fn() }));

vi.mock("@patchsmith/kv", () => ({ getKV: mocks.getKV }));

const { createRateLimiter, ratelimitMiddleware, RateLimitHandlerPlugin } =
  await import("./rate-limiting");

beforeEach(() => {
  mocks.getKV.mockReset().mockReturnValue(null);
});

it("uses the Upstash Redis adapter for weighted fixed-window limits", async () => {
  const evalScript = vi.fn().mockResolvedValue([1, 2, 900]);
  mocks.getKV.mockReturnValue({
    engine: { eval: evalScript },
    type: "upstash",
  });
  const limiter = createRateLimiter({ maxRequests: 3, window: 1000 });

  await expect(limiter.limit("user:1", { weight: 2 })).resolves.toMatchObject({
    limit: 3,
    remaining: 1,
    success: true,
  });
  expect(evalScript).toHaveBeenCalledWith(
    expect.any(String),
    ["patchsmith:ratelimit:user:1"],
    ["2", "1000", "3"]
  );

  evalScript.mockResolvedValueOnce([0, 2, 900]);
  await expect(limiter.limit("user:1", { weight: 2 })).resolves.toMatchObject({
    remaining: 1,
    success: false,
  });
});

it("uses the existing ioredis connection with prefixed keys and a millisecond window", async () => {
  const evalScript = vi.fn().mockResolvedValue([1, 2, 900]);
  mocks.getKV.mockReturnValue({ engine: { eval: evalScript }, type: "redis" });
  const limiter = createRateLimiter({ maxRequests: 3, window: 1000 });

  await expect(limiter.limit("user:1", { weight: 2 })).resolves.toMatchObject({
    limit: 3,
    remaining: 1,
    success: true,
  });
  expect(evalScript).toHaveBeenCalledWith(
    expect.any(String),
    1,
    "patchsmith:ratelimit:user:1",
    "2",
    "1000",
    "3"
  );

  evalScript.mockResolvedValueOnce([0, 2, 900]);
  await expect(limiter.limit("user:1", { weight: 2 })).resolves.toMatchObject({
    remaining: 1,
    success: false,
  });
});

const requestImplementation = () =>
  new Request("https://example.com/rpc/ping", {
    body: JSON.stringify({ json: null }),
    headers: { "content-type": "application/json" },
    method: "POST",
  });

it("deduplicates the limiter per request and returns HTTP 429 with retry headers", async () => {
  const limiter = createRateLimiter({ maxRequests: 1, window: 60_000 });
  const limit = vi.spyOn(limiter, "limit");
  const middleware = ratelimitMiddleware(limiter, () => "user:1");

  const handler = new RPCHandler(
    {
      ping: os
        .use(middleware)
        .use(middleware)
        .handler(() => "pong"),
    },
    { plugins: [new RateLimitHandlerPlugin()] }
  );

  const request = requestImplementation;

  const first = await handler.handle(request(), {
    context: {},
    prefix: "/rpc",
  });

  expect(first.response?.status).toBe(200);
  expect(first.response?.headers.get("ratelimit-limit")).toBe("1");
  expect(limit).toHaveBeenCalledTimes(1);

  const second = await handler.handle(request(), {
    context: {},
    prefix: "/rpc",
  });

  expect(second.response?.status).toBe(429);
  expect(second.response?.headers.get("ratelimit-remaining")).toBe("0");
  expect(Number(second.response?.headers.get("retry-after"))).toBeGreaterThan(
    0
  );
});
