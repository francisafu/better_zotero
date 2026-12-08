import { describe, expect, it } from "vitest";
import {
  buildPrompt,
  stripSplitChar,
  validateTemplate,
} from "../src/translate/prompt";
import { createSseParser } from "../src/translate/sse";

describe("translation prompts", () => {
  it("builds separate system and user content", () => {
    const result = buildPrompt(
      "Translate ${langFrom} into ${langTo}; retain 🔤 and 🔤.\n${sourceText}",
      "English",
      "Chinese (Simplified)",
      "A B",
      "🔤",
    );
    expect(result.system).toBe(
      "Translate English into Chinese (Simplified); retain 🔤 and 🔤.\n",
    );
    expect(result.system).not.toContain("A B");
    expect(result.user).toBe("A B");
  });

  it("replaces every default delimiter with the configured delimiter", () => {
    const result = buildPrompt(
      "Use 🔤 before ${sourceText} and 🔤 after it",
      "English",
      "Chinese",
      "original",
      "<split>",
    );
    expect(result.system).toBe("Use <split> before  and <split> after it");
  });

  it("validates the source token and strips delimiters", () => {
    expect(validateTemplate("Translate: ${sourceText}")).toBe(true);
    expect(validateTemplate("Translate this text")).toBe(false);
    expect(stripSplitChar("译文🔤", "🔤")).toBe("译文");
    expect(stripSplitChar("甲|乙|", "|")).toBe("甲乙");
    expect(stripSplitChar(" unchanged ", "")).toBe(" unchanged ");
  });
});

describe("SSE parser", () => {
  it("handles seven-character slices and extracts final usage", () => {
    const response = [
      `data: ${JSON.stringify({ choices: [{ delta: { content: "这是" } }] })}`,
      "",
      `data: ${JSON.stringify({ choices: [{ delta: { content: "译文" } }] })}`,
      "",
      `data: ${JSON.stringify({
        choices: [],
        usage: {
          prompt_tokens: 120,
          completion_tokens: 30,
          prompt_tokens_details: { cached_tokens: 64 },
        },
      })}`,
      "",
      "data: [DONE]",
      "",
      "",
    ].join("\n");
    const parser = createSseParser();
    let translated = "";
    for (let offset = 0; offset < response.length; offset += 7) {
      translated += parser.feed(response.slice(offset, offset + 7));
    }
    expect(translated).toBe("这是译文");
    expect(parser.getUsage()).toEqual({ in: 120, out: 30, cached: 64 });
  });

  it("uses the alternate cache field and reports missing usage", () => {
    const parser = createSseParser();
    expect(parser.getUsage()).toBeNull();
    parser.feed(
      `data: ${JSON.stringify({
        usage: {
          prompt_tokens: 10,
          completion_tokens: 2,
          prompt_cache_hit_tokens: 3,
        },
      })}\n\n`,
    );
    expect(parser.getUsage()).toEqual({ in: 10, out: 2, cached: 3 });
  });
});
