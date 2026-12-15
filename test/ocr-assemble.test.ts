import { describe, expect, it } from "vitest";
import {
  extractBodyHtml,
  retitleDocumentHtml,
  wrapDocumentHtml,
} from "../src/ocr/assemble";

describe("continuous full-text HTML", () => {
  const body = "<h2>1. 引言</h2><p>第一段</p><table><tbody><tr><td>结果</td></tr></tbody></table><p>最后一段</p>";

  it("keeps one continuous document without page sections or headings", () => {
    const html = wrapDocumentHtml(body, "全文翻译");
    expect(html).toContain("第一段");
    expect(html).toContain("最后一段");
    expect(html).toContain("<td>结果</td>");
    expect(html).not.toContain("section.page");
    expect(html).not.toContain("data-page");
    expect(html).not.toContain("第 1 页");
  });

  it("uses paper-like background and readable text in the saved HTML", () => {
    const html = wrapDocumentHtml(body, "全文翻译");
    expect(html).toContain("background:#fff");
    expect(html).toContain("color:#1f2328");
    expect(extractBodyHtml(html)).toContain("第一段");
    expect(extractBodyHtml(html)).not.toContain("<body>");
  });

  it("updates the document title without changing translated content", () => {
    const html = retitleDocumentHtml(
      '<!doctype html><html><head><title>旧标题</title></head><body><h1>旧标题</h1><p>译文</p></body></html>',
      "新标题",
    );
    expect(html).toContain("<title>新标题</title>");
    expect(html).toContain("<h1>新标题</h1>");
    expect(html).toContain("<p>译文</p>");
  });
});
