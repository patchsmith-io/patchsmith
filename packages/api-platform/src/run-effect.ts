import { Cause, Effect, Exit } from "effect";

/** Translate Effect interruption into an AbortError or the caller's abort reason. */
export const runEffect = async <A, E>(
  effect: Effect.Effect<A, E>,
  options: { signal?: AbortSignal } = {}
): Promise<A> => {
  const exit = await Effect.runPromiseExit(effect, options);

  if (Exit.isSuccess(exit)) {
    return exit.value;
  }

  if (Cause.hasInterruptsOnly(exit.cause)) {
    const reason: unknown = options.signal?.reason;

    throw reason instanceof Error
      ? reason
      : new DOMException("All fibers interrupted without error", "AbortError");
  }

  const error = Cause.squash(exit.cause);

  throw error instanceof Error ? error : new Error(String(error));
};
