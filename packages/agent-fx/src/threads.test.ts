import { readFile, readdir } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { appAgentThread } from "@patchsmith/db/schema/apps";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { AppAgentThreadError, resolveAppAgentThread } from "./threads";

const appId = "a3e7568a-c4f7-4ac0-8c35-71ff0f4cd002";
const otherAppId = "dc0b71e8-8524-479f-b944-4590647e2af4";

const client = new PGlite();
const database = drizzle({ client });

const loadDatabase = vi
  .fn<() => Promise<typeof database>>()
  .mockResolvedValue(database);

beforeAll(async () => {
  // App identity is the fixture; both agent DDL changes come from Drizzle CLI.
  await client.exec("CREATE TABLE app (id uuid PRIMARY KEY)");
  const root = new URL("../../db/src/migrations/", import.meta.url);
  const migrations = await readdir(root);

  const names = migrations
    .filter(
      (entry) =>
        entry.endsWith("_app-agent-sessions") ||
        entry.endsWith("_agent-threads")
    )
    .toSorted();

  const changes = await Promise.all(
    names.map(
      async (name) =>
        await readFile(new URL(`${name}/migration.sql`, root), "utf-8")
    )
  );

  await Array.fromAsync(changes, async (migration) => {
    await client.exec(migration);
  });
  await client.query("INSERT INTO app (id) VALUES ($1), ($2)", [
    appId,
    otherAppId,
  ]);
});

beforeEach(async () => {
  loadDatabase.mockClear();
  await client.exec("TRUNCATE app_agent_lease, app_agent_thread");
});

afterAll(async () => {
  await client.close();
});

describe("app agent threads", () => {
  it.each(["", "not-a-uuid", `${appId}-suffix`])(
    "rejects malformed thread ID %j before accessing the database",
    async (threadId) => {
      await expect(
        resolveAppAgentThread(appId, threadId, loadDatabase)
      ).rejects.toBeInstanceOf(AppAgentThreadError);
      expect(loadDatabase).not.toHaveBeenCalled();
    }
  );

  it("creates independent threads by default and resumes only an explicit existing ID", async () => {
    const first = await resolveAppAgentThread(appId, undefined, loadDatabase);
    const second = await resolveAppAgentThread(appId, undefined, loadDatabase);
    expect(second).not.toBe(first);
    await expect(
      resolveAppAgentThread(appId, first, loadDatabase)
    ).resolves.toBe(first);
    await expect(
      resolveAppAgentThread(otherAppId, first, loadDatabase)
    ).rejects.toThrow("Thread not found");
    await expect(
      resolveAppAgentThread(
        appId,
        "56f50b46-cc17-43ae-a04b-6a8c32a4c788",
        loadDatabase
      )
    ).rejects.toThrow("Thread not found");
  });

  it("rejects invalidated threads", async () => {
    const id = await resolveAppAgentThread(appId, undefined, loadDatabase);
    await database
      .update(appAgentThread)
      .set({ invalidatedAt: new Date() })
      .where(eq(appAgentThread.id, id));

    await expect(
      resolveAppAgentThread(appId, id, loadDatabase)
    ).rejects.toBeInstanceOf(AppAgentThreadError);
  });
});
