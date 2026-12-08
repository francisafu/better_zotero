import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../src/ocr/blocks";

const mocks = vi.hoisted(() => ({ translateText: vi.fn(), loadGlossary: vi.fn() }));
vi.mock("../src/translate/client", () => ({ translateText: mocks.translateText }));
vi.mock("../src/glossary/store", () => ({ loadGlossary: mocks.loadGlossary }));

import { batchBlocks, translateBlocks, translateFailedBlocks } from "../src/ocr/translate";

const prefix = "extensions.zotero.betterzotero.";
let preferences: Map<string, string | boolean>;

function textBlock(text: string): Block {
  return { kind: "text", page: 1, text };
}

beforeEach(() => {
  mocks.translateText.mockReset();
  mocks.loadGlossary.mockReset().mockResolvedValue([]);
  preferences = new Map<string, string | boolean>([
    [prefix + "translate.prompt", "Translate ${langFrom} to ${langTo}. 🔤${sourceText}🔤"],
    [prefix + "translate.langFrom", "auto"],
    [prefix + "translate.langTo", "zh-CN"],
    [prefix + "translate.splitChar", "🔤"],
  ]);
  vi.stubGlobal("Zotero", {
    Prefs: {
      get: (key: string) => preferences.get(key),
      set: (key: string, value: string | boolean) => preferences.set(key, value),
    },
  });
});

describe("OCR text batching", () => {
  it("limits batches to twelve blocks and 1800 characters and breaks at non-text", () => {
    const thirteen = Array.from({ length: 13 }, (_, index) => textBlock(`block-${index}`));
    expect(batchBlocks(thirteen).map((batch) => batch.length)).toEqual([12, 1]);

    const long = batchBlocks([textBlock("a".repeat(1000)), textBlock("b".repeat(801))]);
    expect(long.map((batch) => batch.length)).toEqual([1, 1]);

    const interrupted = batchBlocks([
      textBlock("before"),
      { kind: "table", page: 1, md: "|a|" },
      textBlock("after"),
    ]);
    expect(interrupted.map((batch) => batch[0].text)).toEqual(["before", "after"]);
  });

  it("retries a malformed marker batch once, then translates each block", async () => {
    mocks.translateText
      .mockResolvedValueOnce({ text: "⟦0⟧\n只有甲", usage: null })
      .mockResolvedValueOnce({ text: "⟦0⟧\n仍然只有甲", usage: null })
      .mockResolvedValueOnce({ text: "译文甲🔤", usage: null })
      .mockResolvedValueOnce({ text: "译文乙", usage: null });
    const blocks = [textBlock("Alpha"), textBlock("Beta")];
    const progress = vi.fn();

    await translateBlocks(blocks, progress);

    expect(mocks.translateText).toHaveBeenCalledTimes(4);
    expect(mocks.translateText.mock.calls[0][0].user).toContain("⟦0⟧\nAlpha");
    expect(mocks.translateText.mock.calls[0][0].user).toContain("⟦1⟧\nBeta");
    expect(mocks.translateText.mock.calls[0][0].system).toContain(
      "Output must keep every ⟦n⟧ marker exactly once",
    );
    expect(mocks.translateText.mock.calls.slice(2).map((call) => call[0].user)).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect(blocks.map((block) => block.text)).toEqual(["译文甲", "译文乙"]);
    expect(blocks.map((block) => block.sourceText)).toEqual(["Alpha", "Beta"]);
    expect(blocks.every((block) => block.error === undefined)).toBe(true);
    expect(progress).toHaveBeenCalledWith(1, 1);
  });

  it("uses a valid second batch response without per-block fallback", async () => {
    mocks.translateText
      .mockResolvedValueOnce({ text: "missing markers", usage: null })
      .mockResolvedValueOnce({ text: "⟦0⟧\n译文甲\n⟦1⟧\n译文乙", usage: null });
    const blocks = [textBlock("Alpha"), textBlock("Beta")];

    await translateBlocks(blocks);

    expect(mocks.translateText).toHaveBeenCalledTimes(2);
    expect(blocks.map((block) => block.text)).toEqual(["译文甲", "译文乙"]);
  });

  it("marks an exhausted batch as failed while retaining its source", async () => {
    mocks.translateText.mockRejectedValueOnce(new Error("network exhausted"));
    const block = textBlock("Original paragraph");

    await translateBlocks([block]);

    expect(block).toMatchObject({
      text: "[翻译失败]",
      sourceText: "Original paragraph",
      error: "network exhausted",
    });
    expect(mocks.translateText).toHaveBeenCalledTimes(1);
  });

  it("injects matched glossary terms into full-text batch prompts", async () => {
    preferences.set(prefix + "glossary.enabled", true);
    mocks.loadGlossary.mockResolvedValue([{ source: "LLM", target: "大语言模型" }]);
    mocks.translateText.mockResolvedValue({ text: "⟦0⟧\n大语言模型", usage: null });

    await translateBlocks([textBlock("An LLM response")]);

    expect(mocks.translateText.mock.calls[0][0].system).toContain("LLM → 大语言模型");
  });

  it("keeps same-language full text without AI requests", async () => {
    const blocks = [textBlock("这是中文")];
    await translateBlocks(blocks);
    expect(blocks[0].text).toBe("这是中文");
    expect(mocks.translateText).not.toHaveBeenCalled();
  });
});

describe("OCR failed-block retries", () => {
  it("retries only error blocks from sourceText and returns the remaining count", async () => {
    mocks.translateText
      .mockResolvedValueOnce({ text: "恢复成功", usage: null })
      .mockRejectedValueOnce(new Error("still unavailable"));
    const blocks: Block[] = [
      { kind: "text", page: 1, text: "已有译文", sourceText: "Done" },
      {
        kind: "text",
        page: 1,
        text: "[翻译失败]",
        sourceText: "Retry me",
        error: "old failure",
      },
      {
        kind: "text",
        page: 2,
        text: "[翻译失败]",
        sourceText: "Leave failed",
        error: "old failure",
      },
      { kind: "image", page: 2, dataUrl: "", error: "not a translation" },
    ];

    await expect(translateFailedBlocks(blocks)).resolves.toBe(1);

    expect(mocks.translateText).toHaveBeenCalledTimes(2);
    expect(mocks.translateText.mock.calls.map((call) => call[0].user)).toEqual([
      "Retry me",
      "Leave failed",
    ]);
    expect(blocks[1]).toMatchObject({ text: "恢复成功", sourceText: "Retry me" });
    expect(blocks[1].error).toBeUndefined();
    expect(blocks[2]).toMatchObject({
      text: "[翻译失败]",
      sourceText: "Leave failed",
      error: "still unavailable",
    });
  });
});
