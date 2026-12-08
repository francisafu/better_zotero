import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as StatsModule from "../src/stats";

const prefix = "extensions.zotero.betterzotero.";
let preferences: Map<string, string>;
let statsModule: typeof StatsModule;

const meta: StatsModule.RequestMetadata = {
  service: "ai",
  operation: "translate",
  endpoint: "https://api.example.com/v1/chat/completions?key=secret",
  model: "test-model",
  purpose: "selection",
};

function onlyOperation(stats: StatsModule.Stats) {
  const operations = Object.values(stats.operations);
  expect(operations).toHaveLength(1);
  return operations[0];
}

beforeEach(async () => {
  vi.resetModules();
  preferences = new Map();
  vi.stubGlobal("Zotero", {
    Prefs: {
      get: vi.fn((key: string) => preferences.get(key)),
      set: vi.fn((key: string, value: string) => preferences.set(key, value)),
    },
  });
  statsModule = await import("../src/stats");
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("request statistics", () => {
  it("tracks usage reports and the cache-hit denominator exactly", () => {
    const usages: Array<StatsModule.TokenUsage | null> = [
      { in: 120, out: 30, cached: 64 },
      { in: 80, out: 20, cached: 0 },
      null,
    ];
    for (const usage of usages) {
      const id = statsModule.beginRequest(meta);
      statsModule.recordUsage(id, usage);
      statsModule.finishRequest(id, "success");
    }
    const operation = onlyOperation(statsModule.getStats());
    expect(operation).toMatchObject({
      requests: 3,
      successes: 3,
      failures: 0,
      inFlight: 0,
      inputTokens: 200,
      outputTokens: 50,
      cachedTokens: 64,
      usageReported: 2,
      cacheReported: 2,
      cacheEligibleInputTokens: 200,
    });
    expect(
      (operation.cachedTokens / operation.cacheEligibleInputTokens) * 100,
    ).toBe(32);
    expect(`${operation.usageReported}/${operation.requests}`).toBe("2/3");

    const id = statsModule.beginRequest(meta);
    statsModule.recordUsage(id, { in: 40, out: 8, cached: null });
    statsModule.finishRequest(id, "success");
    const withoutCache = onlyOperation(statsModule.getStats());
    expect(withoutCache.inputTokens).toBe(240);
    expect(withoutCache.outputTokens).toBe(58);
    expect(withoutCache.cacheEligibleInputTokens).toBe(200);
    expect(withoutCache.cachedTokens).toBe(64);
  });

  it("retains concurrent increments and counts a propagated failure once", async () => {
    const first = statsModule.beginRequest(meta);
    const second = statsModule.beginRequest(meta);
    await Promise.all([
      Promise.resolve().then(() => {
        statsModule.recordUsage(first, { in: 10, out: 2, cached: null });
        statsModule.finishRequest(first, "success");
      }),
      Promise.resolve().then(() => {
        statsModule.finishRequest(second, "failure");
        statsModule.finishRequest(second, "failure");
      }),
    ]);
    const operation = onlyOperation(statsModule.getStats());
    expect(operation).toMatchObject({
      requests: 2,
      successes: 1,
      failures: 1,
      inFlight: 0,
      inputTokens: 10,
      outputTokens: 2,
      usageReported: 1,
    });
  });

  it("loads persisted totals after a module restart", async () => {
    const id = statsModule.beginRequest(meta);
    statsModule.recordUsage(id, { in: 12, out: 3, cached: 4 });
    statsModule.finishRequest(id, "success");
    await statsModule.flushStats();

    vi.resetModules();
    statsModule = await import("../src/stats");
    const operation = onlyOperation(statsModule.getStats());
    expect(operation).toMatchObject({
      requests: 1,
      successes: 1,
      inputTokens: 12,
      outputTokens: 3,
      cachedTokens: 4,
    });
  });

  it("keeps in-flight requests when resetting completed totals", () => {
    const completed = statsModule.beginRequest(meta);
    statsModule.finishRequest(completed, "success");
    const pending = statsModule.beginRequest(meta);
    statsModule.recordUsage(pending, { in: 5, out: 1, cached: 0 });
    statsModule.resetStats();

    let operation = onlyOperation(statsModule.getStats());
    expect(operation).toMatchObject({
      requests: 1,
      successes: 0,
      failures: 0,
      inFlight: 1,
      inputTokens: 5,
      outputTokens: 1,
      usageReported: 1,
    });
    statsModule.finishRequest(pending, "success");
    operation = onlyOperation(statsModule.getStats());
    expect(operation).toMatchObject({
      requests: 1,
      successes: 1,
      inFlight: 0,
      inputTokens: 5,
    });
  });

  it("debounces preference writes and flushes immediately", async () => {
    vi.useFakeTimers();
    const setPreference = vi.mocked(Zotero.Prefs.set);
    const first = statsModule.beginRequest(meta);
    statsModule.finishRequest(first, "success");
    const second = statsModule.beginRequest(meta);
    statsModule.finishRequest(second, "failure");
    expect(setPreference).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(499);
    expect(setPreference).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(setPreference).toHaveBeenCalledTimes(1);
    statsModule.beginRequest(meta);
    await statsModule.flushStats();
    expect(setPreference).toHaveBeenCalledTimes(2);
    expect(preferences.get(prefix + "stats")).toContain('"requests":3');
  });

  it("stores only origin and pathname, never query secrets", () => {
    const id = statsModule.beginRequest({
      ...meta,
      endpoint:
        "https://user:password@api.example.com/v1/chat/completions?apiKey=top-secret",
    });
    statsModule.finishRequest(id, "success");
    const serialized = JSON.stringify(statsModule.getStats());
    expect(serialized).toContain(
      "https://api.example.com/v1/chat/completions",
    );
    expect(serialized).not.toContain("top-secret");
    expect(serialized).not.toContain("password");
    expect(serialized).not.toContain("apiKey");
  });
});
