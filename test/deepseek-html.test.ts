import { describe, expect, it } from "vitest";
import {
  markdownDocumentToHtml,
  prepareDeepSeekHtml,
} from "../src/ocr/deepseek-html";
import { inlineMarkup } from "../src/ocr/assemble";

describe("DeepSeek HTML preparation", () => {
  it("removes code fences and renders citations as superscript", () => {
    const html = prepareDeepSeekHtml(
      "```html\n<h2>1. 引言</h2><p>已有研究$ ^{[5]} $表明，单位为$ cm^{-1} $。</p>\n```",
    );
    expect(html).toContain("<h2>1. 引言</h2>");
    expect(html).toContain("<sup>[5]</sup>");
    expect(html).toContain("cm<sup>-1</sup>");
    expect(html).not.toContain("$");
    expect(html).not.toContain("```");
  });

  it("converts Markdown headings even when wrapped in HTML paragraphs", () => {
    expect(prepareDeepSeekHtml("<p>#### 2.1. 水凝胶的合成</p>")).toBe(
      "<h4>2.1. 水凝胶的合成</h4>",
    );
  });

  it("joins layout-only line breaks in Markdown paragraphs", () => {
    const html = markdownDocumentToHtml(
      "### 1. 引言\n作为人体的天然屏障，皮肤提供机械保护，并在\n温度调节和免疫调节中发挥作用。\n\nSkin provides protection and\nregulates temperature.",
    );
    expect(html).toContain("<h3>1. 引言</h3>");
    expect(html).toContain("皮肤提供机械保护，并在温度调节和免疫调节中发挥作用");
    expect(html).toContain("Skin provides protection and regulates temperature");
  });

  it("renders citation and formula residue as inline HTML", () => {
    const html = inlineMarkup("研究$ ^{[4a,6]} $表明，单位为$ cm^{-1} $");
    expect(html).toContain("研究<sup>[4a,6]</sup>表明");
    expect(html).toContain("cm<sup>-1</sup>");
    expect(html).not.toContain("$");
  });
});
