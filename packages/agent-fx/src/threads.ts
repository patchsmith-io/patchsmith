import { and, eq } from "drizzle-orm";
import type { PgAsyncDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

const threadIdSchema = z.uuid();

type ThreadDatabase = Pick<
  PgAsyncDatabase<PgQueryResultHKT>,
  "insert" | "select"
>;

const loadThreadDatabase = async () => {
  const { db } = await import("@patchsmith/db");

  return db;
};

export class AppAgentThreadError extends Error {
  constructor() {
    super(
      "Thread not found for this app or no longer resumable. Start a new thread."
    );
    this.name = "AppAgentThreadError";
  }
}

/** Call only after authorizing the app. An explicit ID always means resume. */
export const resolveAppAgentThread = async (
  appId: string,
  threadId?: string,
  loadDatabase: () => Promise<ThreadDatabase> = loadThreadDatabase
) => {
  if (threadId !== undefined && !threadIdSchema.safeParse(threadId).success) {
    throw new AppAgentThreadError();
  }

  const db = await loadDatabase();
  const { appAgentThread } = await import("@patchsmith/db/schema/apps");

  if (threadId !== undefined) {
    const [thread] = await db
      .select()
      .from(appAgentThread)
      .where(
        and(eq(appAgentThread.id, threadId), eq(appAgentThread.appId, appId))
      );

    if (!thread || thread.invalidatedAt !== null) {
      throw new AppAgentThreadError();
    }

    return thread.id;
  }

  const [thread] = await db
    .insert(appAgentThread)
    .values({ appId })
    .returning({ id: appAgentThread.id });

  if (!thread) {
    throw new Error("Could not create agent thread.");
  }

  return thread.id;
};
