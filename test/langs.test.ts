import { describe, expect, it } from "vitest";
import {
  detectLangName,
  langName,
  resolveLangFrom,
} from "../src/translate/langs";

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

