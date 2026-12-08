export interface SseUsage {
  in: number;
  out: number;
  cached: number | null;
}

interface SsePayload {
  choices?: Array<{
    delta?: {
      content?: string;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
    prompt_cache_hit_tokens?: number;
  } | null;
}

export function createSseParser() {
  let buffer = "";
  let usage: SseUsage | null = null;

  function processLine(line: string): string {
    const normalized = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (!normalized.startsWith("data:")) return "";
    const data = normalized.slice(5).trimStart();
    if (!data || data === "[DONE]") return "";

    const payload = JSON.parse(data) as SsePayload;
    if (payload.usage) {
      const detailedCached = payload.usage.prompt_tokens_details?.cached_tokens;
      const cached =
        typeof detailedCached === "number"
          ? detailedCached
          : typeof payload.usage.prompt_cache_hit_tokens === "number"
            ? payload.usage.prompt_cache_hit_tokens
            : null;
      usage = {
        in: payload.usage.prompt_tokens ?? 0,
        out: payload.usage.completion_tokens ?? 0,
        cached,
      };
    }
    return payload.choices?.[0]?.delta?.content ?? "";
  }

  return {
    feed(chunk: string): string {
      buffer += chunk;
      let output = "";
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        output += processLine(buffer.slice(0, newlineIndex));
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf("\n");
      }
      return output;
    },

    getUsage(): SseUsage | null {
      return usage ? { ...usage } : null;
    },
  };
}
