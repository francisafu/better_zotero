export function createRateLimiter(intervalMs: number): () => Promise<void> {
  let queue = Promise.resolve();
  let lastStart = Number.NEGATIVE_INFINITY;

  return async () => {
    const previous = queue;
    const { promise, resolve } = Promise.withResolvers<void>();
    queue = promise;
    await previous;

    const delay = Math.max(0, lastStart + intervalMs - Date.now());
    if (delay > 0) {
      const pending = Promise.withResolvers<void>();
      setTimeout(pending.resolve, delay);
      await pending.promise;
    }
    lastStart = Date.now();
    resolve();
  };
}
