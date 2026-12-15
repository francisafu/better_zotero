import { getPref } from "../utils/prefs";
import {
  beginRequest,
  finishRequest,
  recordUsage,
  type TokenUsage,
  type TranslationPurpose,
} from "../stats";
import {
  HttpRequestError,
  parseRetryAfter,
  withRetry,
} from "../net/retry";
import { createSseParser } from "./sse";
import { throwIfAborted, withCanceller } from "../net/abort";

export interface TranslateTextOptions {
  system: string;
  user: string;
  stream: boolean;
  onDelta?: (text: string) => void;
  onRetry?: (attempt: number) => void;
  purpose?: TranslationPurpose;
  signal?: AbortSignal;
  fileId?: string;
  endpoint?: string;
  model?: string;
  timeout?: number;
  maxTokens?: number;
}

export interface TranslateTextResult {
  text: string;
  usage: TokenUsage | null;
}

interface UsagePayload {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: {
    cached_tokens?: number;
  } | null;
  prompt_cache_hit_tokens?: number;
}

interface ChatCompletionPayload {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  usage?: UsagePayload | null;
}

function normalizeUsage(usage: UsagePayload | null | undefined): TokenUsage | null {
  if (!usage) return null;
  const detailedCached = usage.prompt_tokens_details?.cached_tokens;
  const cached =
    typeof detailedCached === "number"
      ? detailedCached
      : typeof usage.prompt_cache_hit_tokens === "number"
        ? usage.prompt_cache_hit_tokens
        : null;
  return {
    in: usage.prompt_tokens ?? 0,
    out: usage.completion_tokens ?? 0,
    cached,
  };
}

export function normalizeEndpoint(endpoint: string): string {
  const normalized = endpoint.trim().replace(/\/+$/, "");
  return normalized.endsWith("/chat/completions")
    ? normalized
    : normalized + "/chat/completions";
}

function responseText(xhr: XMLHttpRequest): string {
  const response = xhr.response;
  return typeof response === "string" ? response : String(response ?? "");
}

function retryAfterMs(xhr: XMLHttpRequest): number | null {
  return parseRetryAfter(xhr.getResponseHeader("Retry-After"));
}

export async function translateText(
  options: TranslateTextOptions,
): Promise<TranslateTextResult> {
  throwIfAborted(options.signal);
  const endpoint = options.endpoint ?? getPref<string>("translate.endpoint");
  const apiKey = getPref<string>("translate.apiKey");
  const model = options.model ?? getPref<string>("translate.model");
  if (!endpoint?.trim() || !apiKey?.trim() || !model?.trim()) {
    throw new Error("请先在设置中配置 AI 接口");
  }

  const url = normalizeEndpoint(endpoint);
  const body = JSON.stringify({
    model,
    messages: [
      { role: "system", content: options.system },
      {
        role: "user",
        content: options.fileId
          ? [
              { type: "file", file_id: options.fileId },
              { type: "text", text: options.user },
            ]
          : options.user,
      },
    ],
    stream: options.stream,
    ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
    ...(options.stream ? { stream_options: { include_usage: true } } : {}),
  });

  return withRetry(async () => {
    const requestId = beginRequest({
      service: "ai",
      operation: "translate",
      endpoint: url,
      model,
      purpose: options.purpose ?? "selection",
    });
    const parser = options.stream ? createSseParser() : null;
    let preLength = 0;
    let translated = "";
    let progressError: unknown = null;

    try {
      const xhr = await withCanceller(options.signal, (cancellerReceiver) =>
        Zotero.HTTP.request("POST", url, {
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + apiKey,
          },
          body,
          responseType: "text",
          timeout: options.timeout ?? 120000,
          successCodes: false,
          errorDelayIntervals: [],
          cancellerReceiver,
          requestObserver: (observedXhr: XMLHttpRequest) => {
            if (!parser) return;
            observedXhr.onprogress = () => {
              if (progressError) return;
              try {
                const current = responseText(observedXhr);
                const delta = parser.feed(current.slice(preLength));
                preLength = current.length;
                if (delta) {
                  translated += delta;
                  options.onDelta?.(delta);
                }
              } catch (error) {
                progressError = error;
              }
            };
          },
        }),
      );

      const rawResponse = responseText(xhr);
      if (xhr.status !== 200) {
        if (parser) recordUsage(requestId, parser.getUsage());
        throw new HttpRequestError(
          `AI 请求失败：${xhr.status} ${rawResponse.slice(0, 500)}`,
          {
            status: xhr.status,
            responseText: rawResponse,
            retryAfterMs: retryAfterMs(xhr),
          },
        );
      }
      if (progressError) throw progressError;

      let usage: TokenUsage | null;
      if (parser) {
        const finalDelta = parser.feed("\n");
        if (finalDelta) {
          translated += finalDelta;
          options.onDelta?.(finalDelta);
        }
        usage = parser.getUsage();
        recordUsage(requestId, usage);
        if (!translated) throw new Error("AI 返回为空");
      } else {
        const payload = JSON.parse(rawResponse) as ChatCompletionPayload | null;
        if (!payload || typeof payload !== "object") {
          throw new Error("AI 返回为空");
        }
        usage = normalizeUsage(payload.usage);
        recordUsage(requestId, usage);
        const content = payload.choices?.[0]?.message?.content;
        if (typeof content !== "string") throw new Error("AI 返回为空");
        translated = content;
      }
      finishRequest(requestId, "success");
      return { text: translated, usage };
    } catch (error) {
      if (parser) recordUsage(requestId, parser.getUsage());
      finishRequest(requestId, "failure");
      throw error;
    }
  }, {
    onRetry: (attempt) => options.onRetry?.(attempt),
    signal: options.signal,
  });
}
