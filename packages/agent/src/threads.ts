import { and, eq } from "drizzle-orm";
import { z } from "zod";

const threadIdSchema = z.uuid();

export const legacyPiResumeSchema = z.object({
  data: z.object({ sessionFileName: z.string() }),
  harnessId: z.literal("pi"),
});

export const legacyPiResumeMessage =
  "This thread uses an older Pi checkpoint format. Start a new thread to continue editing this app.";

export class AppAgentThreadError extends Error {
  constructor(
    message = "Thread not found for this app or no longer resumable. Start a new thread."
  ) {
    super(message);
    this.name = "AppAgentThreadError";
  }
}

/** Call only after authorizing the app. An explicit ID always means resume. */
export const resolveAppAgentThread = async (
  appId: string,
  threadId?: string
) => {
  if (threadId !== undefined && !threadIdSchema.safeParse(threadId).success) {
    throw new AppAgentThreadError();
  }

  const { db } = await import("@patchsmith/db");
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

    if (
      thread.resumeState !== null &&
      legacyPiResumeSchema.safeParse(JSON.parse(thread.resumeState)).success
    ) {
      throw new AppAgentThreadError(legacyPiResumeMessage);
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
