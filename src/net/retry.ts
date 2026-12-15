import { isAbortError, sleep, throwIfAborted } from "./abort";

export interface HttpErrorDetails {
  status: number;
  responseText: string;
  retryAfterMs?: number | null;
}

export class HttpRequestError extends Error {
  readonly status: number;
  readonly responseText: string;
  readonly retryAfterMs: number | null;

  constructor(message: string, details: HttpErrorDetails) {
    super(message);
    this.name = "HttpRequestError";
    this.status = details.status;
    this.responseText = details.responseText;
    this.retryAfterMs = details.retryAfterMs ?? null;
  }
}

export interface RetryOptions {
  maxAttempts?: number;
  onRetry?: (attempt: number, error: unknown) => void;
  signal?: AbortSignal;
}

export function parseRetryAfter(
  value: string | null,
  now = Date.now(),
): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Number(trimmed) * 1000);
  }
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

function errorStatus(error: unknown): number | null {
  if (error instanceof HttpRequestError) return error.status;
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
  ) {
    return error.status;
  }
  return null;
}

export function isRetryableError(error: unknown): boolean {
  const status = errorStatus(error);
  if (status !== null) {
    return (
      status === 0 ||
      status === 408 ||
      status === 425 ||
      status === 429 ||
      (status >= 500 && status <= 599)
    );
  }
  if (error instanceof TypeError) return true;
  if (typeof error !== "object" || error === null) return false;
  const name = "name" in error ? String(error.name) : "";
  if (name === "NetworkError" || name === "TimeoutError") return true;
  const code = "code" in error ? String(error.code) : "";
  return [
    "ECONNREFUSED",
    "ECONNRESET",
    "ETIMEDOUT",
    "ENETUNREACH",
    "EAI_AGAIN",
    "NS_ERROR_NET_TIMEOUT",
    "NS_ERROR_OFFLINE",
  ].includes(code);
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  for (let attempt = 1; ; attempt += 1) {
    throwIfAborted(options.signal);
    try {
      return await fn(attempt);
    } catch (error) {
      if (isAbortError(error)) throw error;
      throwIfAborted(options.signal);
      if (attempt >= maxAttempts || !isRetryableError(error)) throw error;
      const retryAfterMs =
        error instanceof HttpRequestError && error.status === 429
          ? error.retryAfterMs
          : null;
      const delay = retryAfterMs ?? 1000 * 2 ** (attempt - 1);
      options.onRetry?.(attempt + 1, error);
      if (delay > 0) await sleep(delay, options.signal);
    }
  }
}
