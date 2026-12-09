import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRateLimiter } from "../src/net/rate-limit";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("easyScholar rate limiter", () => {
  it("starts at most two requests per second in FIFO order", async () => {
    const limit = createRateLimiter(500);
    const starts: number[] = [];
    const requests = Array.from({ length: 5 }, async () => {
      await limit();
      starts.push(Date.now());
    });

    await vi.advanceTimersByTimeAsync(2000);
    await Promise.all(requests);
    expect(starts).toEqual([1000, 1500, 2000, 2500, 3000]);
  });
});
