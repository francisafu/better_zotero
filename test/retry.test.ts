import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HttpRequestError,
  isRetryableError,
  parseRetryAfter,
  withRetry,
} from "../src/net/retry";

function httpError(status: number, retryAfterMs: number | null = null) {
  return new HttpRequestError(`HTTP ${status}`, {
    status,
    responseText: "failure",
    retryAfterMs,
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("withRetry", () => {
  it("retains two 500 failures and succeeds on the third request", async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const result = withRetry(async () => {
      attempts += 1;
      if (attempts < 3) throw httpError(500);
      return "ok";
    });
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe("ok");
    expect(attempts).toBe(3);
  });

  it("aborts a retry wait immediately without another attempt", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const removeListener = vi.spyOn(controller.signal, "removeEventListener");
    const fn = vi.fn(async () => {
      throw httpError(500);
    });
    const onRetry = vi.fn();
    const result = withRetry(fn, { signal: controller.signal, onRetry });
    await Promise.resolve();
    await Promise.resolve();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    controller.abort();

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("does not retry an AbortError even without a signal", async () => {
    const error = new Error("cancelled");
    error.name = "AbortError";
    const fn = vi.fn(async () => {
      throw error;
    });
    await expect(withRetry(fn)).rejects.toBe(error);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not retry 401 or parsing errors", async () => {
    const unauthorized = vi.fn(async () => {
      throw httpError(401);
    });
    await expect(withRetry(unauthorized)).rejects.toMatchObject({ status: 401 });
    expect(unauthorized).toHaveBeenCalledTimes(1);

    const parsing = vi.fn(async () => {
      throw new SyntaxError("invalid JSON");
    });
    await expect(withRetry(parsing)).rejects.toThrow(SyntaxError);
    expect(parsing).toHaveBeenCalledTimes(1);
  });

  it("uses a 429 Retry-After delay of about one second", async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const onRetry = vi.fn();
    const result = withRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) throw httpError(429, 1000);
        return attempts;
      },
      { onRetry },
    );
    await vi.advanceTimersByTimeAsync(999);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(2);
    expect(onRetry).toHaveBeenCalledWith(2, expect.any(HttpRequestError));
  });

  it("recognizes network errors, 408, 425, and 5xx as retryable", () => {
    expect(isRetryableError(new TypeError("fetch failed"))).toBe(true);
    expect(isRetryableError(httpError(408))).toBe(true);
    expect(isRetryableError(httpError(425))).toBe(true);
    expect(isRetryableError(httpError(503))).toBe(true);
    expect(isRetryableError(httpError(400))).toBe(false);
    expect(isRetryableError(new SyntaxError("bad response"))).toBe(false);
  });

  it("parses Retry-After seconds and HTTP dates", () => {
    expect(parseRetryAfter("1")).toBe(1000);
    expect(parseRetryAfter("0")).toBe(0);
    expect(
      parseRetryAfter("Wed, 21 Oct 2015 07:28:00 GMT", Date.parse("Wed, 21 Oct 2015 07:27:59 GMT")),
    ).toBe(1000);
    expect(parseRetryAfter("invalid")).toBeNull();
  });
});
