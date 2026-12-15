import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as StatsModule from "../src/stats";
import type { RunTranslationResult } from "../src/translate/task";
import {
  mockZoteroHttpRequest,
  startTestHttpServer,
  type TestHttpHandler,
  type TestHttpServer,
} from "./helpers/http-server";

const prefix = "extensions.zotero.betterzotero.";
let preferences: Map<string, string | boolean>;
let server: TestHttpServer | null = null;
let statsModule: typeof StatsModule;

function setDefaultPreferences(origin: string): void {
  preferences.set(prefix + "translate.endpoint", origin + "/v1");
  preferences.set(prefix + "translate.apiKey", "secret-ai-key");
  preferences.set(prefix + "translate.model", "test-model");
  preferences.set(prefix + "translate.stream", false);
  preferences.set(
    prefix + "translate.prompt",
    "Translate ${langFrom} to ${langTo}. 🔤${sourceText}🔤",
  );
  preferences.set(prefix + "translate.langFrom", "auto");
  preferences.set(prefix + "translate.langTo", "zh-CN");
  preferences.set(prefix + "translate.splitChar", "🔤");
  preferences.set(prefix + "glossary.enabled", false);
}

async function startServer(handler: TestHttpHandler): Promise<void> {
  server = await startTestHttpServer(handler);
  setDefaultPreferences(server.origin);
}

function onlyOperation() {
  const operations = Object.values(statsModule.getStats().operations);
  expect(operations).toHaveLength(1);
  return operations[0];
}

beforeEach(() => {
  vi.resetModules();
  preferences = new Map();
  vi.stubGlobal("Zotero", {
    Prefs: {
      get: vi.fn((key: string) => preferences.get(key)),
      set: vi.fn((key: string, value: string) => preferences.set(key, value)),
    },
    HTTP: { request: mockZoteroHttpRequest },
  });
});

afterEach(async () => {
  if (statsModule) await statsModule.flushStats();
  await server?.close();
  server = null;
  vi.doUnmock("../src/glossary/store");
  vi.clearAllTimers();
  vi.unstubAllGlobals();
});

describe("AI client and translation tasks", () => {
  it("sends two identical translations as two requests without temperature", async () => {
    await startServer((_request, response) => {
      response.setHeader("Content-Type", "application/json");
      response.end(
        JSON.stringify({ choices: [{ message: { content: "译文🔤" } }] }),
      );
    });
    // Dynamic imports intentionally reload the module-local persisted stats state.
    const { runTranslation } = await import("../src/translate/task");
    statsModule = await import("../src/stats");

    const first: RunTranslationResult = await runTranslation("same source");
    const second: RunTranslationResult = await runTranslation("same source");
    expect(first).toEqual({ text: "译文" });
    expect(second).toEqual({ text: "译文" });
    expect(server?.requests).toHaveLength(2);
    for (const request of server?.requests ?? []) {
      expect(request.url).toBe("/v1/chat/completions");
      const body = JSON.parse(request.body);
      expect(body).not.toHaveProperty("temperature");
      expect(body).not.toHaveProperty("stream_options");
      expect(body.stream).toBe(false);
      expect(body.model).toBe("test-model");
      expect(body.messages[1]).toEqual({
        role: "user",
        content: "same source",
      });
    }
    expect(onlyOperation()).toMatchObject({
      requests: 2,
      successes: 2,
      failures: 0,
      usageReported: 0,
      inputTokens: 0,
      outputTokens: 0,
    });
    expect(JSON.stringify(statsModule.getStats())).not.toContain(
      "secret-ai-key",
    );
  });

  it("sends DeepSeek file content blocks and output limits", async () => {
    await startServer((_request, response) => {
      response.end(JSON.stringify({ choices: [{ message: { content: "译文" } }] }));
    });
    const { translateText } = await import("../src/translate/client");

    await expect(translateText({
      system: "system",
      user: "translate document",
      stream: false,
      fileId: "file-api-test",
      model: "deepseek-flash",
      maxTokens: 131072,
    })).resolves.toMatchObject({ text: "译文" });

    const body = JSON.parse(server?.requests[0]?.body ?? "{}");
    expect(body.model).toBe("deepseek-flash");
    expect(body.max_tokens).toBe(131072);
    expect(body.messages[1]).toEqual({
      role: "user",
      content: [
        { type: "file", file_id: "file-api-test" },
        { type: "text", text: "translate document" },
      ],
    });
  });

  it("normalizes usage and cache reports from non-streaming responses", async () => {
    const usages = [
      { prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 64 } },
      { prompt_tokens: 80, completion_tokens: 20, prompt_cache_hit_tokens: 0 },
      undefined,
    ];
    await startServer((_request, response) => {
      const usage = usages.shift();
      response.end(
        JSON.stringify({
          choices: [{ message: { content: "译文" } }],
          ...(usage ? { usage } : {}),
        }),
      );
    });
    const { translateText } = await import("../src/translate/client");
    statsModule = await import("../src/stats");
    for (let index = 0; index < 3; index += 1) {
      await expect(
        translateText({ system: "system", user: "source", stream: false }),
      ).resolves.toMatchObject({ text: "译文" });
    }
    const operation = onlyOperation();
    expect(operation).toMatchObject({
      requests: 3,
      successes: 3,
      inputTokens: 200,
      outputTokens: 50,
      cachedTokens: 64,
      cacheReported: 2,
      cacheEligibleInputTokens: 200,
      usageReported: 2,
    });
    expect(
      ((operation.cachedTokens / operation.cacheEligibleInputTokens) * 100).toFixed(1),
    ).toBe("32.0");
  });

  it("uses requestObserver for SSE and requests final usage", async () => {
    await startServer((_request, response) => {
      response.setHeader("Content-Type", "text/event-stream");
      response.end(
        [
          `data: ${JSON.stringify({ choices: [{ delta: { content: "流式" } }] })}`,
          "",
          `data: ${JSON.stringify({ choices: [{ delta: { content: "译文" } }] })}`,
          "",
          `data: ${JSON.stringify({ usage: { prompt_tokens: 9, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 3 } } })}`,
          "",
          "data: [DONE]",
          "",
        ].join("\n"),
      );
    });
    preferences.set(prefix + "translate.stream", true);
    const { translateText } = await import("../src/translate/client");
    statsModule = await import("../src/stats");
    const deltas: string[] = [];
    const result = await translateText({
      system: "system",
      user: "source",
      stream: true,
      onDelta: (delta) => deltas.push(delta),
    });
    expect(result).toEqual({
      text: "流式译文",
      usage: { in: 9, out: 2, cached: 3 },
    });
    expect(deltas.join("")).toBe("流式译文");
    const body = JSON.parse(server?.requests[0]?.body ?? "{}");
    expect(body).not.toHaveProperty("temperature");
    expect(body.stream_options).toEqual({ include_usage: true });
  });

  it("rebuilds the SSE parser on retry and records partial usage", async () => {
    let requestCount = 0;
    await startServer((_request, response) => {
      requestCount += 1;
      response.setHeader("Content-Type", "text/event-stream");
      if (requestCount === 1) {
        response.statusCode = 429;
        response.setHeader("Retry-After", "0");
        response.end(
          `data: ${JSON.stringify({ choices: [{ delta: { content: "旧残片" } }] })}\n\ndata: ${JSON.stringify({ usage: { prompt_tokens: 4, completion_tokens: 1, prompt_cache_hit_tokens: 2 } })}\n\n`,
        );
        return;
      }
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "新译文" } }] })}\n\ndata: ${JSON.stringify({ usage: { prompt_tokens: 6, completion_tokens: 2, prompt_cache_hit_tokens: 3 } })}\n\ndata: [DONE]\n\n`,
      );
    });
    const { translateText } = await import("../src/translate/client");
    statsModule = await import("../src/stats");
    const onRetry = vi.fn();
    const result = await translateText({
      system: "system",
      user: "source",
      stream: true,
      onRetry,
    });
    expect(result.text).toBe("新译文");
    expect(onRetry).toHaveBeenCalledWith(2);
    expect(server?.requests).toHaveLength(2);
    expect(onlyOperation()).toMatchObject({
      requests: 2,
      successes: 1,
      failures: 1,
      inputTokens: 10,
      outputTokens: 3,
      cachedTokens: 5,
      usageReported: 2,
    });
  });

  it("cancels an active streaming request without retrying and finishes stats once", async () => {
    setDefaultPreferences("http://ai.test");
    const controller = new AbortController();
    const cancel = vi.fn();
    const onRetry = vi.fn();
    const request = vi.fn((
      _method: string,
      _url: string,
      options: {
        cancellerReceiver?: (canceller: () => void) => void;
        requestObserver?: (xhr: XMLHttpRequest) => void;
      },
    ) => {
      options.cancellerReceiver?.(cancel);
      options.requestObserver?.({ onprogress: null } as unknown as XMLHttpRequest);
      return Promise.withResolvers<XMLHttpRequest>().promise;
    });
    vi.stubGlobal("Zotero", {
      Prefs: Zotero.Prefs,
      HTTP: { request },
    });
    const { translateText } = await import("../src/translate/client");
    statsModule = await import("../src/stats");

    const result = translateText({
      system: "system",
      user: "source",
      stream: true,
      signal: controller.signal,
      onRetry,
    });
    expect(request).toHaveBeenCalledTimes(1);
    controller.abort();

    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
    expect(onlyOperation()).toMatchObject({
      requests: 1,
      successes: 0,
      failures: 1,
      inFlight: 0,
    });
  });

  it("counts a non-retryable task failure only once", async () => {
    await startServer((_request, response) => {
      response.statusCode = 401;
      response.end("unauthorized");
    });
    const { runTranslation } = await import("../src/translate/task");
    statsModule = await import("../src/stats");
    const result = await runTranslation("source");
    expect(result.text).toBe("");
    expect(result.error).toContain("AI 请求失败：401");
    expect(server?.requests).toHaveLength(1);
    expect(onlyOperation()).toMatchObject({
      requests: 1,
      successes: 0,
      failures: 1,
      inFlight: 0,
    });
  });

  it("injects every matched glossary term into the system prompt", async () => {
    const entries = Array.from({ length: 25 }, (_, index) => ({
      source: `TERM${index}`,
      target: `术语${index}`,
    }));
    vi.doMock("../src/glossary/store", () => ({
      loadGlossary: async () => entries,
    }));
    await startServer((_request, response) => {
      response.end(
        JSON.stringify({ choices: [{ message: { content: "译文" } }] }),
      );
    });
    preferences.set(prefix + "glossary.enabled", true);
    const { runTranslation } = await import("../src/translate/task");
    statsModule = await import("../src/stats");
    const source = entries.map((entry) => entry.source).join(" ");
    await expect(runTranslation(source)).resolves.toEqual({ text: "译文" });
    const body = JSON.parse(server?.requests[0]?.body ?? "{}");
    const system = body.messages[0].content as string;
    expect(system).toContain("Terminology (must follow):");
    for (const entry of entries) {
      expect(system).toContain(`${entry.source} → ${entry.target}`);
    }
  });

  it("does not send or count a request when AI configuration is missing", async () => {
    await startServer((_request, response) => response.end("unexpected"));
    preferences.set(prefix + "translate.apiKey", "");
    const { runTranslation } = await import("../src/translate/task");
    statsModule = await import("../src/stats");
    await expect(runTranslation("source")).resolves.toEqual({
      text: "",
      error: "请先在设置中配置 AI 接口",
    });
    expect(server?.requests).toHaveLength(0);
    expect(statsModule.getStats().operations).toEqual({});
  });

  it("returns the source without a request when source and target languages match", async () => {
    await startServer((_request, response) => response.end("unexpected"));
    const { runTranslation } = await import("../src/translate/task");
    statsModule = await import("../src/stats");
    await expect(runTranslation("这是中文")).resolves.toEqual({ text: "这是中文" });
    expect(server?.requests).toHaveLength(0);
    expect(statsModule.getStats().operations).toEqual({});
  });
});
