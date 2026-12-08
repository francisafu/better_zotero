import { describe, expect, it } from "vitest";
import {
  detectLangName,
  langName,
  resolveLangFrom,
} from "../src/translate/langs";
import { mergeFragments } from "../src/translate/stash";

describe("language helpers", () => {
  it.each([
    ["汉字", "Chinese"],
    ["これは日本語です", "Japanese"],
    ["한국어", "Korean"],
    ["Привет", "Russian"],
    ["مرحبا", "Arabic"],
    ["Hello", "English"],
  ])("detects %s as %s", (text, expected) => {
    expect(detectLangName(text)).toBe(expected);
  });

  it("maps language codes and resolves automatic source language", () => {
    expect(langName("zh-CN")).toBe("Chinese (Simplified)");
    expect(langName("de")).toBe("German");
    expect(resolveLangFrom("auto", "Hello")).toBe("English");
    expect(resolveLangFrom("fr", "ignored")).toBe("French");
  });
});

describe("mergeFragments", () => {
  it("removes the longest overlap", () => {
    expect(mergeFragments(["alpha beta", "beta gamma"])).toBe(
      "alpha beta gamma",
    );
  });

  it("does not insert spaces between Chinese sentences", () => {
    expect(mergeFragments(["句子一，", "句子二。"])).toBe("句子一，句子二。");
  });

  it("removes duplicate and empty fragments", () => {
    expect(mergeFragments(["same", "same", "  ", "same"])).toBe("same");
  });

  it("preserves input order and spaces adjacent ASCII words", () => {
    expect(mergeFragments(["B", "A"])).toBe("B A");
  });
});
