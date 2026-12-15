export function createAbortError(): Error {
  const error = new Error("操作已中止");
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown): error is Error {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

function abortReason(signal: AbortSignal): Error {
  return isAbortError(signal.reason) ? signal.reason : createAbortError();
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortReason(signal);
}

export function sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  if (!signal) {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, milliseconds);
    return promise;
  }
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const onAbort = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", onAbort);
    reject(abortReason(signal));
  };
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", onAbort);
    resolve();
  }, milliseconds);
  signal.addEventListener("abort", onAbort, { once: true });
  return promise;
}

export async function withCanceller<T>(
  signal: AbortSignal | undefined,
  start: (
    cancellerReceiver: (canceller: () => void) => void,
  ) => Promise<T>,
): Promise<T> {
  throwIfAborted(signal);
  if (!signal) return start(() => {});

  let cancel: (() => void) | undefined;
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const onAbort = () => {
    try {
      cancel?.();
    } catch {
      // Cancellation must still surface as AbortError.
    }
    reject(abortReason(signal));
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    const pending = start((canceller) => {
      cancel = canceller;
      if (signal.aborted) onAbort();
    });
    return await Promise.race([pending, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
